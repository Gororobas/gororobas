import { Array as EffectArray, Option, Result, Schema } from "effect"

import { ClaimAdded, ClaimData } from "../claims.js"
import {
  ExternalDataObserved,
  ObservedProviderData,
  observationSuccessData,
} from "../external-data.js"
import { ArticlePath, GbifTaxonId, SyntropediaPlantId, WikiArticleId, WikidataId } from "../ids.js"

export const PathMatchKind = Schema.Literals(["ID", "LEGACY_HANDLE", "NAME", "SCIENTIFIC_NAME"])

export type PathMatchKind = typeof PathMatchKind.Type

export const ArticlePathTarget = Schema.Struct({
  path: ArticlePath,
  articleId: WikiArticleId,
  matchKind: PathMatchKind,
})

export type ArticlePathTarget = typeof ArticlePathTarget.Type

export const ArticlesByPath = Schema.Struct({
  entries: Schema.Array(ArticlePathTarget),
})

export type ArticlesByPath = typeof ArticlesByPath.Type

export const ExternalIdsProjection = Schema.Struct({
  articleId: WikiArticleId,
  wikidataId: Schema.OptionFromNullOr(WikidataId),
  gbifTaxonId: Schema.OptionFromNullOr(GbifTaxonId),
  syntropediaPlantId: Schema.OptionFromNullOr(SyntropediaPlantId),
})

export type ExternalIdsProjection = typeof ExternalIdsProjection.Type

export const ExternalIdsByArticle = Schema.Struct({
  entries: Schema.Array(ExternalIdsProjection),
})

export type ExternalIdsByArticle = typeof ExternalIdsByArticle.Type

const lastClaimMatch = <Output>(
  claims: ReadonlyArray<ClaimAdded>,
  pick: (claim: ClaimAdded) => Result.Result<Output, void>,
): Option.Option<Output> => {
  const matches = EffectArray.filterMap(claims, pick)

  return EffectArray.last(matches)
}

const extractWikidataFirstGbifId = (
  observation: ExternalDataObserved,
): Option.Option<GbifTaxonId> =>
  Option.flatMap(observationSuccessData(observation), (data) => {
    if (!ObservedProviderData.guards.WIKIDATA(data)) {
      return Option.none()
    }

    const payload = data.payload

    return EffectArray.head(payload.gbifTaxonIds)
  })

/**
 * Derive authoritative external IDs for an article from its claims and latest Wikidata P846 fallback.
 */
export const resolveExternalIdsForArticle = (input: {
  readonly articleId: WikiArticleId
  readonly claims: ReadonlyArray<ClaimAdded>
  readonly observations: ReadonlyArray<ExternalDataObserved>
}): ExternalIdsProjection => {
  const wikidataId = lastClaimMatch(input.claims, (claim) =>
    ClaimData.guards.WIKIDATA_ID(claim.data)
      ? Result.succeed(claim.data.wikidataId)
      : Result.failVoid,
  )

  const claimedGbifId = lastClaimMatch(input.claims, (claim) =>
    ClaimData.guards.GBIF_TAXON_ID(claim.data)
      ? Result.succeed(claim.data.taxonId)
      : Result.failVoid,
  )

  const wikidataFallbackGbifId = EffectArray.head(
    EffectArray.filterMap(input.observations, (observation) =>
      Result.fromOption(extractWikidataFirstGbifId(observation), () => undefined),
    ),
  )

  const syntropediaPlantId = lastClaimMatch(input.claims, (claim) =>
    ClaimData.guards.SYNTROPEDIA_PLANT_ID(claim.data)
      ? Result.succeed(claim.data.syntropediaPlantId)
      : Result.failVoid,
  )

  return ExternalIdsProjection.make({
    articleId: input.articleId,
    wikidataId,
    gbifTaxonId: Option.isSome(claimedGbifId) ? claimedGbifId : wikidataFallbackGbifId,
    syntropediaPlantId,
  })
}
