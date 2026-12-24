import { Option, Schema } from "effect"

import {
  EntityObservedId,
  ExternalObservationId,
  ExternalProvider,
  GbifTaxonId,
  SyntropediaPlantId,
  WikiEntityId,
  WikidataId,
} from "./ids.js"
import {
  AgroforestryStratum,
  ClimateZone,
  CrownForm,
  EdiblePlantPart,
  PlantGrowthForm,
  PlantGrowthRate,
  LeafPersistence,
  NonEmptyTrimmedString,
  PlantUsageByHumans,
  PlantPropagationMethod,
  PlantPruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  HttpUrl,
  UtcTimestamp,
} from "./primitives.js"

export const WikidataObservedData = Schema.Struct({
  wikidataId: WikidataId,
  revisionId: Schema.Int,
  sourceUrl: HttpUrl,
  labels: Schema.Record(Schema.String, NonEmptyTrimmedString),
  descriptions: Schema.Record(Schema.String, NonEmptyTrimmedString),
  taxonNames: Schema.Array(NonEmptyTrimmedString),
  gbifTaxonIds: Schema.Array(GbifTaxonId),
  wikipediaUrls: Schema.Record(Schema.String, HttpUrl),
  imageFilenames: Schema.Array(NonEmptyTrimmedString),
})

export type WikidataObservedData = typeof WikidataObservedData.Type

export const GbifTaxonClassificationNode = Schema.Struct({
  taxonId: GbifTaxonId,
  scientificName: NonEmptyTrimmedString,
  taxonRank: NonEmptyTrimmedString,
})

export type GbifTaxonClassificationNode = typeof GbifTaxonClassificationNode.Type

export const GbifVernacularName = Schema.Struct({
  vernacularName: NonEmptyTrimmedString,
  language: Schema.String,
})

export type GbifVernacularName = typeof GbifVernacularName.Type

export const GbifMediaItem = Schema.Struct({
  identifier: HttpUrl,
  creator: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  license: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  references: Schema.OptionFromNullOr(HttpUrl),
})

export type GbifMediaItem = typeof GbifMediaItem.Type

export const GbifObservedData = Schema.Struct({
  taxonId: GbifTaxonId,
  checklistKey: NonEmptyTrimmedString,
  sourceUrl: HttpUrl,
  scientificName: NonEmptyTrimmedString,
  taxonRank: NonEmptyTrimmedString,
  classification: Schema.Array(GbifTaxonClassificationNode),
  vernacularNames: Schema.Array(GbifVernacularName),
  media: Schema.Array(GbifMediaItem),
})

export type GbifObservedData = typeof GbifObservedData.Type

export const SyntropediaObservedData = Schema.Struct({
  syntropediaPlantId: SyntropediaPlantId,
  sourceUrl: HttpUrl,
  scientificName: NonEmptyTrimmedString,
  scientificNameSynonyms: Schema.Array(NonEmptyTrimmedString),
  family: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  names: Schema.Record(Schema.String, Schema.Array(NonEmptyTrimmedString)),
  strata: Schema.Array(AgroforestryStratum),
  successionalGroup: Schema.OptionFromNullOr(SuccessionalGroup),
  growthForm: Schema.OptionFromNullOr(PlantGrowthForm),
  growthRate: Schema.OptionFromNullOr(PlantGrowthRate),
  pruningResponse: Schema.OptionFromNullOr(PlantPruningResponse),
  leafPersistence: Schema.OptionFromNullOr(LeafPersistence),
  heightCmRange: Schema.OptionFromNullOr(
    Schema.Struct({
      minimum: Schema.Finite,
      maximum: Schema.Finite,
    }),
  ),
  crownDiameterCmRange: Schema.OptionFromNullOr(
    Schema.Struct({
      minimum: Schema.Finite,
      maximum: Schema.Finite,
    }),
  ),
  crownForm: Schema.OptionFromNullOr(CrownForm),
  climateZones: Schema.Array(ClimateZone),
  seedStorageBehavior: Schema.OptionFromNullOr(SeedStorageBehavior),
  usages: Schema.Array(PlantUsageByHumans),
  plantingMethods: Schema.Array(PlantPropagationMethod),
  edibleParts: Schema.Array(EdiblePlantPart),
  daysToHarvest: Schema.OptionFromNullOr(
    Schema.Struct({
      minimum: Schema.Int,
      maximum: Schema.Int,
    }),
  ),
  hasToxicityWarning: Schema.Boolean,
})

export type SyntropediaObservedData = typeof SyntropediaObservedData.Type

export const ObservedProviderData = Schema.TaggedUnion({
  WIKIDATA: { payload: WikidataObservedData },
  GBIF: { payload: GbifObservedData },
  SYNTROPEDIA: { payload: SyntropediaObservedData },
})

export type ObservedProviderData = typeof ObservedProviderData.Type

export const ExternalObservationOutcome = Schema.TaggedUnion({
  SUCCESS: { data: ObservedProviderData },
  FAILURE: { message: NonEmptyTrimmedString, retryable: Schema.Boolean },
})

export type ExternalObservationOutcome = typeof ExternalObservationOutcome.Type

export const ExternalDataObserved = Schema.TaggedStruct("ExternalDataObserved", {
  observationId: ExternalObservationId,
  articleId: WikiEntityId,
  provider: ExternalProvider,
  entityObservedId: EntityObservedId,
  observedAt: UtcTimestamp,
  outcome: ExternalObservationOutcome,
})

export type ExternalDataObserved = typeof ExternalDataObserved.Type

export const observationSuccessData = (
  observation: ExternalDataObserved,
): Option.Option<ObservedProviderData> =>
  ExternalObservationOutcome.match(observation.outcome, {
    SUCCESS: ({ data }) => Option.some(data),
    FAILURE: () => Option.none(),
  })
