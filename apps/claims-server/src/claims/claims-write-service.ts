import {
  ArticleKind,
  ArticleRegistryEntry,
  ClaimAdded,
  ClaimData,
  ClaimId,
  ClaimsArticleNotFoundError,
  ClaimsRateLimitExceededError,
  ClaimsValidationError,
  CreateArticleInput,
  CreateArticleResponse,
  CreateClaimInput,
  NonEmptyTrimmedString,
  ProfileId,
  WikiArticleId,
  app,
  insertArticle,
  insertClaimAdded,
} from "@gororobas/claims-domain"
import { IdGen } from "@gororobas/domain"
import {
  Array as EffectArray,
  Clock,
  Context,
  DateTime,
  Effect,
  HashMap,
  Layer,
  Option,
  Ref,
  Result,
  Schema,
} from "effect"
import type { JazzDb } from "jazz-tools/effect"
import { JazzBackend } from "jazz-tools/effect/backend"

const rateLimitWindowMs = 60_000

const maxClaimsPerWindow = 20

export type ClaimWriteInput = {
  readonly input: CreateClaimInput
  readonly authorProfileId: ProfileId
  readonly webRequest: Option.Option<Request>
}

export type ArticleCreateWriteInput = {
  readonly input: CreateArticleInput
  readonly authorProfileId: ProfileId
  readonly webRequest: Option.Option<Request>
}

export class ClaimsWriteService extends Context.Service<
  ClaimsWriteService,
  {
    readonly createClaim: (
      params: ClaimWriteInput,
    ) => Effect.Effect<
      ClaimAdded,
      ClaimsRateLimitExceededError | ClaimsArticleNotFoundError | ClaimsValidationError
    >
    readonly createArticle: (
      params: ArticleCreateWriteInput,
    ) => Effect.Effect<CreateArticleResponse, ClaimsRateLimitExceededError | ClaimsValidationError>
  }
>()("claims-server/ClaimsWriteService") {
  static readonly make = Effect.fn("ClaimsWriteService.make")(function* () {
    const jazzBackend = yield* JazzBackend
    const idGen = yield* IdGen
    const rateWindowRef = yield* Ref.make(HashMap.empty<ProfileId, ReadonlyArray<number>>())

    const acquireAttributedDb = Effect.fn("ClaimsWriteService.acquireAttributedDb")(function* (
      webRequest: Option.Option<Request>,
    ): Effect.fn.Return<JazzDb> {
      if (Option.isNone(webRequest)) {
        return yield* jazzBackend.authority
      }

      const result = yield* Effect.result(jazzBackend.withAttribution(webRequest.value))

      return Result.isSuccess(result) ? result.success : yield* jazzBackend.authority
    })

    const consumeRateLimitQuota = Effect.fn("ClaimsWriteService.consumeRateLimitQuota")(function* (
      profileId: ProfileId,
      weight = 1,
    ) {
      const nowMs = yield* Clock.currentTimeMillis
      const cutoffMs = nowMs - rateLimitWindowMs

      const result = yield* Ref.modify(rateWindowRef, (windows) => {
        const existing = Option.getOrElse(HashMap.get(windows, profileId), () => [])
        const recent = EffectArray.filter(existing, (ts) => ts > cutoffMs)

        if (recent.length + weight > maxClaimsPerWindow) {
          const oldest = recent[0] ?? nowMs

          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((oldest + rateLimitWindowMs - nowMs) / 1000),
          )

          return [Option.some(retryAfterSeconds), HashMap.set(windows, profileId, recent)] as const
        }

        const additions = EffectArray.replicate(nowMs, weight)
        const updated = [...recent, ...additions]

        return [Option.none<number>(), HashMap.set(windows, profileId, updated)] as const
      })

      if (Option.isSome(result)) {
        const message = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          `Rate limit exceeded: max ${maxClaimsPerWindow} claims per minute`,
        ).pipe(Effect.orDie)

        return yield* new ClaimsRateLimitExceededError({
          message,
          retryAfterSeconds: result.value,
        })
      }
    })

    const createClaim = Effect.fn("ClaimsWriteService.createClaim")(function* (
      params: ClaimWriteInput,
    ) {
      yield* consumeRateLimitQuota(params.authorProfileId, 1)

      const authorityDb = yield* jazzBackend.authority

      const lookupResult = yield* Effect.result(
        authorityDb.one(app.articles.where({ articleId: params.input.articleId })),
      )

      if (Result.isFailure(lookupResult)) {
        const message = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          `Article lookup failed: ${String(lookupResult.failure)}`,
        ).pipe(Effect.orDie)

        return yield* new ClaimsValidationError({ message })
      }

      if (Option.isNone(lookupResult.success)) {
        return yield* new ClaimsArticleNotFoundError({
          pathOrId: yield* Schema.decodeEffect(NonEmptyTrimmedString)(params.input.articleId).pipe(
            Effect.orDie,
          ),
        })
      }

      const nowMs = yield* Clock.currentTimeMillis
      const claimId = yield* Schema.decodeEffect(ClaimId)(idGen.generate()).pipe(Effect.orDie)

      const claim = ClaimAdded.make({
        claimId,
        articleId: params.input.articleId,
        claimType: params.input.data._tag,
        authorProfileId: Option.some(params.authorProfileId),
        claimedAt: DateTime.makeUnsafe(nowMs),
        context: params.input.context,
        note: params.input.note,
        data: params.input.data,
      })

      const writeDb = yield* acquireAttributedDb(params.webRequest)
      const insertResult = yield* Effect.result(insertClaimAdded(writeDb, claim))

      if (Result.isFailure(insertResult)) {
        const message = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          `Failed to append claim event: ${String(insertResult.failure)}`,
        ).pipe(Effect.orDie)

        return yield* new ClaimsValidationError({ message })
      }

      return insertResult.success
    })

    const createArticle = Effect.fn("ClaimsWriteService.createArticle")(function* (
      params: ArticleCreateWriteInput,
    ) {
      const claimCount = Math.max(1, params.input.initialClaims.length)
      yield* consumeRateLimitQuota(params.authorProfileId, claimCount)

      const nowMs = yield* Clock.currentTimeMillis

      const articleId = yield* Schema.decodeEffect(WikiArticleId)(idGen.generate()).pipe(
        Effect.orDie,
      )

      const kind: ArticleKind = params.input.kind

      const entry = ArticleRegistryEntry.make({
        articleId,
        kind,
        legacyHandle: params.input.legacyHandle,
        createdAt: DateTime.makeUnsafe(nowMs),
      })

      const writeDb = yield* acquireAttributedDb(params.webRequest)
      const articleOutcome = yield* Effect.result(insertArticle(writeDb, entry))

      if (Result.isFailure(articleOutcome)) {
        const message = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          `Failed to create article: ${String(articleOutcome.failure)}`,
        ).pipe(Effect.orDie)

        return yield* new ClaimsValidationError({ message })
      }

      const claimsOutcome = yield* Effect.result(
        Effect.forEach(
          params.input.initialClaims,
          (data: ClaimData) =>
            Effect.gen(function* () {
              const claimTimestamp = yield* Clock.currentTimeMillis

              const claimId = yield* Schema.decodeEffect(ClaimId)(idGen.generate()).pipe(
                Effect.orDie,
              )

              const claim = ClaimAdded.make({
                claimId,
                articleId,
                claimType: data._tag,
                authorProfileId: Option.some(params.authorProfileId),
                claimedAt: DateTime.makeUnsafe(claimTimestamp),
                context: Option.none(),
                note: Option.none(),
                data,
              })

              return yield* insertClaimAdded(writeDb, claim)
            }),
          { concurrency: 1 },
        ),
      )

      if (Result.isFailure(claimsOutcome)) {
        const message = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          `Failed to insert initial claims: ${String(claimsOutcome.failure)}`,
        ).pipe(Effect.orDie)

        return yield* new ClaimsValidationError({ message })
      }

      return CreateArticleResponse.make({
        article: articleOutcome.success,
        createdClaims: claimsOutcome.success,
      })
    })

    return {
      createClaim,
      createArticle,
    }
  })

  static readonly layer = Layer.effect(this, this.make())
}
