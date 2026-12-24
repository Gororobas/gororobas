import { Option, Schema } from "effect"

import {
  ClaimId,
  GbifTaxonId,
  MediaAssetId,
  ProfileId,
  SyntropediaPlantId,
  WikiEntityId,
  WikidataId,
} from "./ids.js"
import {
  AgroforestryStratum,
  ClaimNameString,
  CrownForm,
  EdiblePlantPart,
  GrammaticalGender,
  PlantGrowthForm,
  PlantGrowthRate,
  IntNonNegative,
  LeafPersistence,
  LoroDocUpdateBase64,
  NonEmptyTrimmedString,
  PlantLifecycle,
  PlantUsageByHumans,
  PlantPropagationMethod,
  PlantPruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  SupportedLanguage,
  UtcTimestamp,
} from "./primitives.js"

export const ClaimContext = Schema.TaggedUnion({
  PLACE_ARTICLE: { placeArticleId: WikiEntityId },
  TEXT: { text: NonEmptyTrimmedString },
})

export type ClaimContext = typeof ClaimContext.Type

type NumericRange = {
  readonly minimum: Option.Option<number>
  readonly maximum: Option.Option<number>
}

const makeAtLeastOneBoundFilter = (identifier: string) =>
  Schema.makeFilter(
    (range: NumericRange) =>
      Option.isSome(range.minimum) || Option.isSome(range.maximum)
        ? true
        : "At least one bound must be provided",
    {
      identifier,
      title: "Range has at least one bound",
      description: "Ensures a numeric range specifies a minimum, maximum, or both",
    },
  )

const makeOrderedBoundsFilter = (identifier: string) =>
  Schema.makeFilter(
    (range: NumericRange) => {
      if (Option.isSome(range.minimum) && Option.isSome(range.maximum)) {
        return range.minimum.value <= range.maximum.value
          ? true
          : "Minimum must be less than or equal to maximum"
      }

      return true
    },
    {
      identifier,
      title: "Range bounds ordered",
      description: "Ensures minimum is less than or equal to maximum when both are provided",
    },
  )

export const FiniteNumberRange = Schema.Struct({
  minimum: Schema.OptionFromNullOr(Schema.Finite),
  maximum: Schema.OptionFromNullOr(Schema.Finite),
}).check(
  makeAtLeastOneBoundFilter("FiniteNumberRangeAtLeastOneBound"),
  makeOrderedBoundsFilter("FiniteNumberRangeOrdered"),
)

export type FiniteNumberRange = typeof FiniteNumberRange.Type

export const NonNegativeIntRange = Schema.Struct({
  minimum: Schema.OptionFromNullOr(IntNonNegative),
  maximum: Schema.OptionFromNullOr(IntNonNegative),
}).check(
  makeAtLeastOneBoundFilter("NonNegativeIntRangeAtLeastOneBound"),
  makeOrderedBoundsFilter("NonNegativeIntRangeOrdered"),
)

export type NonNegativeIntRange = typeof NonNegativeIntRange.Type

export const ClaimData = Schema.TaggedUnion({
  NAME: {
    language: SupportedLanguage,
    value: ClaimNameString,
    gender: Schema.OptionFromNullOr(GrammaticalGender),
  },
  SCIENTIFIC_NAME: {
    value: ClaimNameString,
  },
  ORIGIN_TEXT: {
    language: SupportedLanguage,
    value: NonEmptyTrimmedString,
  },
  ARTICLE_TEXT: {
    language: SupportedLanguage,
    loroUpdate: LoroDocUpdateBase64,
  },
  STRATUM: {
    value: AgroforestryStratum,
  },
  SUCCESSIONAL_GROUP: {
    value: SuccessionalGroup,
  },
  LIFECYCLE: {
    value: PlantLifecycle,
  },
  PRUNING_RESPONSE: {
    value: PlantPruningResponse,
    seasonNote: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  },
  GROWTH_FORM: {
    value: PlantGrowthForm,
  },
  GROWTH_RATE: {
    value: PlantGrowthRate,
  },
  LEAF_PERSISTENCE: {
    value: LeafPersistence,
  },
  CROWN_FORM: {
    value: CrownForm,
  },
  SEED_STORAGE_BEHAVIOR: {
    value: SeedStorageBehavior,
  },
  PLANTING_METHOD: {
    value: PlantPropagationMethod,
  },
  EDIBLE_PART: {
    value: EdiblePlantPart,
  },
  PLANT_USAGE: {
    value: PlantUsageByHumans,
  },
  HEIGHT_CM: {
    range: FiniteNumberRange,
  },
  CROWN_DIAMETER_CM: {
    range: FiniteNumberRange,
  },
  TEMPERATURE_C: {
    range: FiniteNumberRange,
  },
  DAYS_TO_HARVEST: {
    range: NonNegativeIntRange,
  },
  COMPANION_PLANT: {
    companionArticleId: WikiEntityId,
  },
  PHOTO: {
    mediaAssetId: MediaAssetId,
    orderIndex: IntNonNegative,
  },
  CULTIVAR_OF: {
    parentArticleId: WikiEntityId,
  },
  WIKIDATA_ID: {
    wikidataId: WikidataId,
  },
  GBIF_TAXON_ID: {
    taxonId: GbifTaxonId,
  },
  SYNTROPEDIA_PLANT_ID: {
    syntropediaPlantId: SyntropediaPlantId,
  },
})

export type ClaimData = typeof ClaimData.Type

export const ClaimType = Schema.Literals([
  "NAME",
  "SCIENTIFIC_NAME",
  "ORIGIN_TEXT",
  "ARTICLE_TEXT",
  "STRATUM",
  "SUCCESSIONAL_GROUP",
  "LIFECYCLE",
  "PRUNING_RESPONSE",
  "GROWTH_FORM",
  "GROWTH_RATE",
  "LEAF_PERSISTENCE",
  "CROWN_FORM",
  "SEED_STORAGE_BEHAVIOR",
  "PLANTING_METHOD",
  "EDIBLE_PART",
  "PLANT_USAGE",
  "HEIGHT_CM",
  "CROWN_DIAMETER_CM",
  "TEMPERATURE_C",
  "DAYS_TO_HARVEST",
  "COMPANION_PLANT",
  "PHOTO",
  "CULTIVAR_OF",
  "WIKIDATA_ID",
  "GBIF_TAXON_ID",
  "SYNTROPEDIA_PLANT_ID",
])

export type ClaimType = typeof ClaimType.Type

export const ClaimAdded = Schema.TaggedStruct("ClaimAdded", {
  claimId: ClaimId,
  articleId: WikiEntityId,
  claimType: ClaimType,
  authorProfileId: Schema.OptionFromNullOr(ProfileId),
  claimedAt: UtcTimestamp,
  context: Schema.OptionFromNullOr(ClaimContext),
  note: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  data: ClaimData,
})

export type ClaimAdded = typeof ClaimAdded.Type

export const CreateClaimInput = Schema.Struct({
  articleId: WikiEntityId,
  context: Schema.OptionFromNullOr(ClaimContext),
  note: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  data: ClaimData,
})

export type CreateClaimInput = typeof CreateClaimInput.Type
