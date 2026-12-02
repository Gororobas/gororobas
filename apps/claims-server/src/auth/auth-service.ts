import {
  AuthSessionSummary,
  ClaimsUnauthorizedError,
  ClaimsValidationError,
  NonEmptyTrimmedString,
  ProfileId,
  ProfileRecord,
  SignUpProfileInput,
  insertProfile,
  queryProfiles,
} from "@gororobas/claims-domain"
import { IdGen } from "@gororobas/domain"
import { Array as EffectArray, Context, Effect, Layer, Option, Order, Result, Schema } from "effect"
import type { HttpServerRequest } from "effect/http"
import { JazzBackend } from "jazz-tools/effect/backend"

import { SessionStoreService } from "./session-store-service.js"

const byProfileName: Order.Order<ProfileRecord> = Order.mapInput(
  Order.String,
  (profile: ProfileRecord) => profile.name.toLowerCase(),
)

const makeValidationError = Effect.fn("AuthService.makeValidationError")(function* (
  message: string,
) {
  const validMessage = yield* Schema.decodeEffect(NonEmptyTrimmedString)(message).pipe(Effect.orDie)

  return new ClaimsValidationError({ message: validMessage })
})

export class AuthService extends Context.Service<
  AuthService,
  {
    readonly getSession: (
      cookieHeader: Option.Option<string>,
    ) => Effect.Effect<AuthSessionSummary, ClaimsValidationError>
    readonly signInPersona: (profileId: ProfileId) => Effect.Effect<
      {
        readonly summary: AuthSessionSummary
        readonly setCookieHeader: string
      },
      ClaimsValidationError
    >
    readonly signUpProfile: (input: SignUpProfileInput) => Effect.Effect<
      {
        readonly profile: ProfileRecord
        readonly setCookieHeader: string
      },
      ClaimsValidationError
    >
    readonly signOut: (cookieHeader: Option.Option<string>) => Effect.Effect<
      {
        readonly summary: AuthSessionSummary
        readonly clearCookieHeader: string
      },
      ClaimsValidationError
    >
    readonly requireProfile: (
      request: HttpServerRequest.HttpServerRequest,
    ) => Effect.Effect<ProfileRecord, ClaimsUnauthorizedError>
  }
>()("claims-server/AuthService") {
  static readonly make = Effect.fn("AuthService.make")(function* () {
    const jazzBackend = yield* JazzBackend
    const sessionStore = yield* SessionStoreService
    const idGen = yield* IdGen

    const listSortedProfiles = Effect.fn("AuthService.listSortedProfiles")(function* () {
      const authorityDb = yield* jazzBackend.authority
      const outcome = yield* Effect.result(queryProfiles(authorityDb))

      if (Result.isFailure(outcome)) {
        return yield* yield* makeValidationError(
          `Failed to load profiles: ${String(outcome.failure)}`,
        )
      }

      return EffectArray.sort(outcome.success, byProfileName)
    })

    const buildSessionSummary = Effect.fn("AuthService.buildSessionSummary")(function* (
      currentProfileId: Option.Option<ProfileId>,
    ) {
      const availablePersonas = yield* listSortedProfiles()

      const currentProfile = Option.flatMap(currentProfileId, (id) =>
        EffectArray.findFirst(availablePersonas, (persona) => persona.profileId === id),
      )

      return AuthSessionSummary.make({
        currentProfile,
        availablePersonas,
      })
    })

    const getSession = Effect.fn("AuthService.getSession")(function* (
      cookieHeader: Option.Option<string>,
    ) {
      const profileId = yield* sessionStore.resolveProfileId(cookieHeader)

      return yield* buildSessionSummary(profileId)
    })

    const signInPersona = Effect.fn("AuthService.signInPersona")(function* (profileId: ProfileId) {
      const personas = yield* listSortedProfiles()

      const matched = EffectArray.findFirst(personas, (persona) => persona.profileId === profileId)

      if (Option.isNone(matched)) {
        return yield* yield* makeValidationError(`Unknown persona profile ID: ${profileId}`)
      }

      const accountOutcome = yield* Effect.result(jazzBackend.createAccountFor(profileId))

      const issued = yield* sessionStore.issueSession(profileId)

      if (Result.isFailure(accountOutcome)) {
        return yield* yield* makeValidationError(
          `Could not ensure Jazz account: ${String(accountOutcome.failure)}`,
        )
      }

      const summary = AuthSessionSummary.make({
        currentProfile: matched,
        availablePersonas: personas,
      })

      return {
        summary,
        setCookieHeader: issued.setCookieHeader,
      }
    })

    const signUpProfile = Effect.fn("AuthService.signUpProfile")(function* (
      input: SignUpProfileInput,
    ) {
      const existingPersonas = yield* listSortedProfiles()
      const normalizedHandle = input.handle.toLowerCase()

      const duplicate = EffectArray.findFirst(
        existingPersonas,
        (persona) => persona.handle.toLowerCase() === normalizedHandle,
      )

      if (Option.isSome(duplicate)) {
        return yield* yield* makeValidationError(`Handle @${input.handle} is already registered`)
      }

      const profileId = yield* Schema.decodeEffect(ProfileId)(idGen.generate()).pipe(Effect.orDie)

      const profile = ProfileRecord.make({
        profileId,
        handle: input.handle,
        name: input.name,
        bio: input.bio,
        location: input.location,
        photoAssetId: Option.none(),
      })

      const authorityDb = yield* jazzBackend.authority
      const insertOutcome = yield* Effect.result(insertProfile(authorityDb, profile))

      if (Result.isFailure(insertOutcome)) {
        return yield* yield* makeValidationError(
          `Failed to create profile: ${String(insertOutcome.failure)}`,
        )
      }

      const accountOutcome = yield* Effect.result(jazzBackend.createAccountFor(profileId))

      if (Result.isFailure(accountOutcome)) {
        return yield* yield* makeValidationError(
          `Failed to create Jazz account: ${String(accountOutcome.failure)}`,
        )
      }

      const issued = yield* sessionStore.issueSession(profileId)

      return {
        profile: insertOutcome.success,
        setCookieHeader: issued.setCookieHeader,
      }
    })

    const signOut = Effect.fn("AuthService.signOut")(function* (
      cookieHeader: Option.Option<string>,
    ) {
      const clearCookieHeader = yield* sessionStore.revokeByHeader(cookieHeader)
      const summary = yield* buildSessionSummary(Option.none())

      return { summary, clearCookieHeader }
    })

    const requireProfile = Effect.fn("AuthService.requireProfile")(function* (
      request: HttpServerRequest.HttpServerRequest,
    ) {
      const cookieHeader = Option.fromNullishOr(request.headers["cookie"])
      const profileIdOption = yield* sessionStore.resolveProfileId(cookieHeader)

      if (Option.isNone(profileIdOption)) {
        const message = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          "Sign in as a persona or create an account before submitting claims.",
        ).pipe(Effect.orDie)

        return yield* new ClaimsUnauthorizedError({ message })
      }

      const sessionResult = yield* Effect.result(getSession(cookieHeader))

      if (Result.isFailure(sessionResult)) {
        return yield* new ClaimsUnauthorizedError({
          message: sessionResult.failure.message,
        })
      }

      if (Option.isNone(sessionResult.success.currentProfile)) {
        const message = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          "Session profile no longer exists.",
        ).pipe(Effect.orDie)

        return yield* new ClaimsUnauthorizedError({ message })
      }

      return sessionResult.success.currentProfile.value
    })

    return {
      getSession,
      signInPersona,
      signUpProfile,
      signOut,
      requireProfile,
    }
  })

  static readonly layer = Layer.effect(this, this.make())
}
