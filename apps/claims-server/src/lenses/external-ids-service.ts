import {
  ClaimsArticleNotFoundError,
  ExternalIdsProjection,
  NonEmptyTrimmedString,
  WikiArticleId,
  app,
  queryArticleClaims,
  queryLatestArticleObservations,
  resolveExternalIdsForArticle,
} from "@gororobas/claims-domain"
import { Context, Effect, Layer, Option, Result, Schema } from "effect"
import { JazzBackend } from "jazz-tools/effect/backend"

export class ExternalIdsService extends Context.Service<
  ExternalIdsService,
  {
    readonly getForArticle: (
      articleId: WikiArticleId,
    ) => Effect.Effect<ExternalIdsProjection, ClaimsArticleNotFoundError>
  }
>()("claims-server/ExternalIdsService") {
  static readonly make = Effect.fn("ExternalIdsService.make")(function* () {
    const jazzBackend = yield* JazzBackend

    const getForArticle = Effect.fn("ExternalIdsService.getForArticle")(function* (
      articleId: WikiArticleId,
    ) {
      const authorityDb = yield* jazzBackend.authority

      const articleOutcome = yield* Effect.result(
        authorityDb.one(app.articles.where({ articleId })),
      )

      const articleOption = Result.isSuccess(articleOutcome)
        ? articleOutcome.success
        : Option.none()

      if (Option.isNone(articleOption)) {
        const pathOrId = yield* Schema.decodeEffect(NonEmptyTrimmedString)(articleId).pipe(
          Effect.orDie,
        )

        return yield* new ClaimsArticleNotFoundError({ pathOrId })
      }

      const claimsOutcome = yield* Effect.result(queryArticleClaims(authorityDb, articleId))

      const obsOutcome = yield* Effect.result(
        queryLatestArticleObservations(authorityDb, articleId),
      )

      const claims = Result.isSuccess(claimsOutcome) ? claimsOutcome.success : []
      const observations = Result.isSuccess(obsOutcome) ? obsOutcome.success : []

      return resolveExternalIdsForArticle({
        articleId,
        claims,
        observations,
      })
    })

    return { getForArticle }
  })

  static readonly layer = Layer.effect(this, this.make())
}
