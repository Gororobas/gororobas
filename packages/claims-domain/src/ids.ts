import {
  GbifTaxonId,
  MediaAssetId,
  ProfileId,
  SyntropediaPlantId,
  WikiArticleId,
  WikidataId,
} from "@gororobas/domain"
import { Schema } from "effect"

export { GbifTaxonId, MediaAssetId, ProfileId, SyntropediaPlantId, WikiArticleId, WikidataId }

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const ClaimId = Schema.String.check(Schema.isPattern(uuidPattern)).pipe(
  Schema.brand("ClaimId"),
)

export type ClaimId = typeof ClaimId.Type

export const ExternalObservationId = Schema.String.check(Schema.isPattern(uuidPattern)).pipe(
  Schema.brand("ExternalObservationId"),
)

export type ExternalObservationId = typeof ExternalObservationId.Type

export const EntityObservedId = Schema.NonEmptyString.pipe(Schema.brand("EntityObservedId"))

export type EntityObservedId = typeof EntityObservedId.Type

export const ArticlePath = Schema.NonEmptyString.pipe(Schema.brand("ArticlePath"))

export type ArticlePath = typeof ArticlePath.Type

export const ExternalProvider = Schema.Literals(["WIKIDATA", "GBIF", "SYNTROPEDIA"])

export type ExternalProvider = typeof ExternalProvider.Type

export const formatEntityObservedId = ({
  articleId,
  provider,
}: {
  readonly articleId: WikiArticleId
  readonly provider: ExternalProvider
}): EntityObservedId => Schema.decodeSync(EntityObservedId)(`${articleId}:${provider}`)
