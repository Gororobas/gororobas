import { ExternalObservationOutcome } from "@gororobas/claims-domain"
import { Array as EffectArray, Effect, Option } from "effect"

import { ExternalDataService } from "../external-data/external-data-service.js"
import { ArticlesByPathService } from "../lenses/articles-by-path-service.js"
import { ExternalIdsService } from "../lenses/external-ids-service.js"

export type ExternalDataMigrationStats = {
  readonly articlesWithWikidata: number
  readonly fetched: number
  readonly failed: number
  readonly articlesWithGbif: number
}

/**
 * The Gel dumps hold no provider observations, only Wikidata IDs. Wikidata is what names an
 * article's GBIF taxon, so the fetch runs per article after the claims are migrated: Wikidata
 * first, then GBIF with the taxon ID Wikidata observed. A provider failure is logged and the
 * article skipped, so a flaky response doesn't abort a run that can be repeated.
 */
export const migrateExternalData = Effect.fn("GelMigration.migrateExternalData")(function* () {
  const articlesByPath = yield* ArticlesByPathService
  const externalIds = yield* ExternalIdsService
  const externalData = yield* ExternalDataService

  const articles = yield* articlesByPath.listArticles

  const withWikidata = EffectArray.getSomes(
    yield* Effect.forEach(
      articles,
      ({ article }) =>
        externalIds.getForArticle(article.articleId).pipe(
          Effect.map((ids) =>
            Option.isSome(ids.wikidataId) ? Option.some(article.articleId) : Option.none(),
          ),
          Effect.orElseSucceed(() => Option.none()),
        ),
      { concurrency: 8 },
    ),
  )

  // Wikidata answers a burst with 429, which the fetch records as a failed observation.
  const results = yield* Effect.forEach(
    withWikidata,
    (articleId) =>
      externalData.fetchAndPersistArticle(articleId).pipe(
        Effect.map((result) => ({
          isWikidataObserved: EffectArray.some(
            result.observations,
            (observation) =>
              observation.provider === "WIKIDATA" &&
              ExternalObservationOutcome.guards.SUCCESS(observation.outcome),
          ),
          hasGbif: Option.isSome(result.externalIds.gbifTaxonId),
        })),
        Effect.tapError((error) =>
          Effect.logWarning("External data fetch failed", { articleId, error }),
        ),
        Effect.option,
        Effect.tap(() => Effect.sleep("300 millis")),
      ),
    { concurrency: 1 },
  )

  const settled = EffectArray.getSomes(results)

  return {
    articlesWithWikidata: withWikidata.length,
    fetched: EffectArray.filter(settled, (result) => result.isWikidataObserved).length,
    failed:
      withWikidata.length -
      EffectArray.filter(settled, (result) => result.isWikidataObserved).length,
    articlesWithGbif: EffectArray.filter(settled, (result) => result.hasGbif).length,
  } satisfies ExternalDataMigrationStats
})
