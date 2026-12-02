import { ProfileId } from "@gororobas/claims-domain"
import { IdGen } from "@gororobas/domain"
import {
  Array as EffectArray,
  Clock,
  Context,
  Effect,
  HashMap,
  Layer,
  Option,
  Ref,
  Schema,
  String as EffectString,
} from "effect"
import { acceptDeviceAccounts, type DeviceAccountsAnswer } from "jazz-tools/backend"

export type JazzAuthAnswer =
  | DeviceAccountsAnswer
  | {
      readonly userId: string
      readonly expiresAt: number
    }

export const sessionCookieName = "gororobas_claims_session"

const sessionTtlMs = 7 * 24 * 60 * 60 * 1000

type SessionEntry = {
  readonly profileId: ProfileId
  readonly expiresAtMs: number
}

const parseCookies = (cookieHeader: Option.Option<string>): HashMap.HashMap<string, string> =>
  Option.match(cookieHeader, {
    onNone: () => HashMap.empty(),
    onSome: (header) =>
      EffectArray.reduce(header.split(";"), HashMap.empty<string, string>(), (acc, part) => {
        const trimmed = EffectString.trim(part)
        const equalsIndex = trimmed.indexOf("=")

        if (equalsIndex <= 0) {
          return acc
        }

        const key = EffectString.trim(trimmed.slice(0, equalsIndex))
        const rawValue = EffectString.trim(trimmed.slice(equalsIndex + 1))

        return HashMap.set(acc, key, decodeURIComponent(rawValue))
      }),
  })

const readSessionTokenFromHeader = (cookieHeader: Option.Option<string>): Option.Option<string> =>
  HashMap.get(parseCookies(cookieHeader), sessionCookieName)

const SessionToken = Schema.String.pipe(Schema.brand("SessionToken"))

export class SessionStoreService extends Context.Service<
  SessionStoreService,
  {
    readonly issueSession: (profileId: ProfileId) => Effect.Effect<{
      readonly token: string
      readonly setCookieHeader: string
      readonly profileId: ProfileId
    }>
    readonly resolveProfileId: (
      cookieHeader: Option.Option<string>,
    ) => Effect.Effect<Option.Option<ProfileId>>
    readonly revokeByHeader: (cookieHeader: Option.Option<string>) => Effect.Effect<string>
    readonly authenticateWebRequest: (request: Request) => Effect.Effect<JazzAuthAnswer>
  }
>()("claims-server/SessionStoreService") {
  static readonly make = Effect.fn("SessionStoreService.make")(function* () {
    const idGen = yield* IdGen
    const sessionsRef = yield* Ref.make(HashMap.empty<string, SessionEntry>())

    const issueSession = Effect.fn("SessionStoreService.issueSession")(function* (
      profileId: ProfileId,
    ) {
      const token = yield* Schema.decodeEffect(SessionToken)(idGen.generate()).pipe(Effect.orDie)
      const nowMs = yield* Clock.currentTimeMillis
      const expiresAtMs = nowMs + sessionTtlMs

      yield* Ref.update(sessionsRef, (sessions) =>
        HashMap.set(sessions, token, { profileId, expiresAtMs }),
      )

      const maxAgeSeconds = Math.floor(sessionTtlMs / 1000)
      const setCookieHeader = `${sessionCookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`

      return { token, setCookieHeader, profileId }
    })

    const resolveSessionEntry = Effect.fn("SessionStoreService.resolveSessionEntry")(function* (
      cookieHeader: Option.Option<string>,
    ) {
      const tokenOption = readSessionTokenFromHeader(cookieHeader)

      if (Option.isNone(tokenOption)) {
        return Option.none<SessionEntry>()
      }

      const nowMs = yield* Clock.currentTimeMillis
      const sessions = yield* Ref.get(sessionsRef)
      const entryOption = HashMap.get(sessions, tokenOption.value)

      if (Option.isNone(entryOption)) {
        return Option.none<SessionEntry>()
      }

      if (entryOption.value.expiresAtMs <= nowMs) {
        yield* Ref.update(sessionsRef, (map) => HashMap.remove(map, tokenOption.value))

        return Option.none<SessionEntry>()
      }

      return entryOption
    })

    const resolveProfileId = Effect.fn("SessionStoreService.resolveProfileId")(function* (
      cookieHeader: Option.Option<string>,
    ) {
      const entry = yield* resolveSessionEntry(cookieHeader)

      return Option.map(entry, (item) => item.profileId)
    })

    const revokeByHeader = Effect.fn("SessionStoreService.revokeByHeader")(function* (
      cookieHeader: Option.Option<string>,
    ) {
      const tokenOption = readSessionTokenFromHeader(cookieHeader)

      if (Option.isSome(tokenOption)) {
        yield* Ref.update(sessionsRef, (map) => HashMap.remove(map, tokenOption.value))
      }

      return `${sessionCookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    })

    const authenticateWebRequest = Effect.fn("SessionStoreService.authenticateWebRequest")(
      function* (request: Request): Effect.fn.Return<JazzAuthAnswer> {
        const cookieHeader = Option.fromNullishOr(request.headers.get("cookie"))
        const entryOption = yield* resolveSessionEntry(cookieHeader)

        return Option.match(entryOption, {
          onNone: () => acceptDeviceAccounts(request),
          onSome: (entry) => ({
            userId: entry.profileId,
            expiresAt: Math.floor(entry.expiresAtMs / 1000),
          }),
        })
      },
    )

    return {
      issueSession,
      resolveProfileId,
      revokeByHeader,
      authenticateWebRequest,
    }
  })

  static readonly layer = Layer.effect(this, this.make())
}
