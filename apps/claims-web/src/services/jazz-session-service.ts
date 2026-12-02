import {
  type ArticleRegistryEntry,
  type ClaimAdded,
  type ExternalDataObserved,
  type ProfileRecord,
  type WikiArticleId,
  streamArticleClaims,
  streamArticles,
  streamLatestArticleObservations,
  streamProfiles,
} from "@gororobas/claims-domain"
import { Context, Effect, HashMap, Layer, Option, Queue, Stream } from "effect"
import { type Db, type JazzSession, createJazzClient } from "jazz-tools"
import { Jazz } from "jazz-tools/effect"

export interface ArticleDataBundle {
  readonly articleId: WikiArticleId
  readonly claims: ReadonlyArray<ClaimAdded>
  readonly observations: ReadonlyArray<ExternalDataObserved>
  readonly profilesById: HashMap.HashMap<string, ProfileRecord>
}

export interface DirectorySnapshot {
  readonly articles: ReadonlyArray<ArticleRegistryEntry>
  readonly profiles: ReadonlyArray<ProfileRecord>
}

const buildProfilesMap = (
  profiles: ReadonlyArray<ProfileRecord>,
): HashMap.HashMap<string, ProfileRecord> =>
  HashMap.fromIterable(profiles.map((profile) => [profile.profileId, profile] as const))

export class JazzSessionService extends Context.Service<
  JazzSessionService,
  {
    readonly session: JazzSession<{ readonly db: Db }>
    readonly refreshSession: Effect.Effect<void>
    readonly statusStream: Stream.Stream<string>
    readonly streamDirectory: Stream.Stream<DirectorySnapshot>
    readonly streamArticleBundle: (articleId: WikiArticleId) => Stream.Stream<ArticleDataBundle>
  }
>()("claims-web/JazzSessionService") {
  static readonly make = Effect.fn("JazzSessionService.make")(function* () {
    const session = yield* Effect.acquireRelease(
      Effect.tryPromise(() =>
        createJazzClient({
          serverUrl: "/jazz",
          initial: "device",
          client: () => import("jazz-tools/local-first"),
        }),
      ),
      (activeSession) => Effect.ignore(Effect.tryPromise(() => activeSession.close())),
    ).pipe(Effect.orDie)

    const refreshSession = Effect.ignore(Effect.tryPromise(() => session.refresh())).pipe(
      Effect.withSpan("JazzSessionService.refreshSession"),
    )

    const statusStream: Stream.Stream<string> = Stream.callback<string>((queue) =>
      Effect.gen(function* () {
        const pushSnapshot = () => {
          const snap = session.getSnapshot()
          const label = snap.localFirst ? "Local-first sincronizado" : `Sync: ${snap.status}`

          Queue.offerUnsafe(queue, label)
        }

        pushSnapshot()

        const unsubscribe = session.subscribe(pushSnapshot)

        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))
      }),
    )

    const streamReadyDb: Stream.Stream<Option.Option<Db>> = Stream.callback<Option.Option<Db>>(
      (queue) =>
        Effect.gen(function* () {
          const push = () => {
            const snap = session.getSnapshot()

            if (snap.status === "ready" && snap.client !== undefined) {
              Queue.offerUnsafe(queue, Option.some(snap.client.db))
            } else {
              Queue.offerUnsafe(queue, Option.none())
            }
          }

          push()

          const unsubscribe = session.subscribe(push)

          yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))
        }),
    )

    const streamDirectory: Stream.Stream<DirectorySnapshot> = streamReadyDb.pipe(
      Stream.switchMap((dbOpt) =>
        Option.match(dbOpt, {
          onNone: () => Stream.empty,
          onSome: (coreDb) => {
            const jazzDb = Jazz.fromDb(coreDb)

            return Stream.zipLatest(streamArticles(jazzDb), streamProfiles(jazzDb)).pipe(
              Stream.map(([articles, profiles]) => ({
                articles,
                profiles,
              })),
              Stream.catchCause((cause) =>
                Stream.fromEffect(Effect.logWarning("Jazz directory stream error", cause)).pipe(
                  Stream.drain,
                ),
              ),
            )
          },
        }),
      ),
    )

    const streamArticleBundle = (articleId: WikiArticleId): Stream.Stream<ArticleDataBundle> =>
      streamReadyDb.pipe(
        Stream.switchMap((dbOpt) =>
          Option.match(dbOpt, {
            onNone: () => Stream.empty,
            onSome: (coreDb) => {
              const jazzDb = Jazz.fromDb(coreDb)

              return Stream.zipLatestAll(
                streamArticleClaims(jazzDb, articleId),
                streamLatestArticleObservations(jazzDb, articleId),
                streamProfiles(jazzDb),
              ).pipe(
                Stream.map(([claims, observations, profiles]) => ({
                  articleId,
                  claims,
                  observations,
                  profilesById: buildProfilesMap(profiles),
                })),
                Stream.catchCause((cause) =>
                  Stream.fromEffect(
                    Effect.logWarning("Jazz article bundle stream error", cause),
                  ).pipe(Stream.drain),
                ),
              )
            },
          }),
        ),
      )

    return {
      session,
      refreshSession,
      statusStream,
      streamDirectory,
      streamArticleBundle,
    }
  })

  static readonly layer = Layer.effect(this, this.make())
}
