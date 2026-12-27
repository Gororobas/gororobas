import { Schema } from "effect"

import { UsdaPlantsSymbol } from "../../common/external-identifiers.js"
import { HttpUrl, NonEmptyTrimmedString } from "../../common/primitives.js"
import type {
  PlantGrowthForm,
  PlantGrowthRate,
  PlantLifecycle,
  PlantPropagationMethod,
} from "../enums.js"

/**
 * USDA PLANTS Database normalized plant record (NRCS).
 * U.S. Federal Government work in the public domain; accessible via `plantsservices.sc.egov.usda.gov/api/`
 * and bulk CSV exports.
 */

export const UsdaGrowthHabit = Schema.Literals([
  "TREE",
  "SHRUB",
  "SUBSHRUB",
  "FORB_HERB",
  "GRAMINOID",
  "VINE",
  "NONVASCULAR",
  "LICHENOUS",
])

export type UsdaGrowthHabit = typeof UsdaGrowthHabit.Type

export const UsdaDuration = Schema.Literals(["ANNUAL", "BIENNIAL", "PERENNIAL"])
export type UsdaDuration = typeof UsdaDuration.Type

export const UsdaPropagationMethod = Schema.Literals([
  "BARE_ROOT",
  "BULB",
  "CONTAINER",
  "CORM",
  "CUTTINGS",
  "SEED",
  "SOD",
  "SPRIGS",
  "TUBERS",
])

export type UsdaPropagationMethod = typeof UsdaPropagationMethod.Type

export const UsdaToleranceLevel = Schema.Literals(["NONE", "LOW", "MEDIUM", "HIGH"])
export type UsdaToleranceLevel = typeof UsdaToleranceLevel.Type

export const UsdaGrowthRate = Schema.Literals(["SLOW", "MODERATE", "RAPID"])
export type UsdaGrowthRate = typeof UsdaGrowthRate.Type

const UsdaCharacteristics = Schema.Struct({
  activeGrowthPeriod: Schema.NullOr(NonEmptyTrimmedString),
  growthRate: Schema.NullOr(UsdaGrowthRate),
  matureHeightFeet: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThan(0))),
  foliagePorositySummer: Schema.NullOr(Schema.Literals(["POROUS", "MODERATE", "DENSE"])),
  hasLeafRetention: Schema.NullOr(Schema.Boolean),
  shadeTolerance: Schema.NullOr(Schema.Literals(["INTOLERANT", "INTERMEDIATE", "TOLERANT"])),
  droughtTolerance: Schema.NullOr(UsdaToleranceLevel),
  salinityTolerance: Schema.NullOr(UsdaToleranceLevel),
  fertilityRequirement: Schema.NullOr(Schema.Literals(["LOW", "MEDIUM", "HIGH"])),
  phMin: Schema.NullOr(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 14 }))),
  phMax: Schema.NullOr(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 14 }))),
  precipitationMinInches: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  precipitationMaxInches: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  minTemperatureFahrenheit: Schema.NullOr(Schema.Finite),
  frostFreeDaysMin: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  nitrogenFixation: Schema.NullOr(UsdaToleranceLevel),
  isPalatableHuman: Schema.NullOr(Schema.Boolean),
  palatabilityBrowseAnimal: Schema.NullOr(Schema.Literals(["LOW", "MEDIUM", "HIGH"])),
  palatabilityGrazeAnimal: Schema.NullOr(Schema.Literals(["LOW", "MEDIUM", "HIGH"])),
  hasSeedPersistence: Schema.NullOr(Schema.Boolean),
  propagationMethods: Schema.Array(UsdaPropagationMethod),
}).check(
  Schema.makeFilter(
    ({ phMin, phMax }) => phMin === null || phMax === null || phMin <= phMax || "phMin <= phMax",
    {
      identifier: "UsdaPhRangeOrder",
      title: "USDA pH range order",
      description: "Minimum pH cannot exceed maximum pH.",
    },
  ),
  Schema.makeFilter(
    ({ precipitationMinInches, precipitationMaxInches }) =>
      precipitationMinInches === null ||
      precipitationMaxInches === null ||
      precipitationMinInches <= precipitationMaxInches ||
      "precipitationMinInches <= precipitationMaxInches",
    {
      identifier: "UsdaPrecipitationRangeOrder",
      title: "USDA precipitation range order",
      description: "Minimum precipitation cannot exceed maximum precipitation.",
    },
  ),
)

export const UsdaPlant = Schema.Struct({
  symbol: UsdaPlantsSymbol,
  acceptedSymbol: Schema.NullOr(UsdaPlantsSymbol),
  scientificName: NonEmptyTrimmedString,
  scientificNameWithAuthor: Schema.NullOr(NonEmptyTrimmedString),
  commonName: Schema.NullOr(NonEmptyTrimmedString),
  family: Schema.NullOr(NonEmptyTrimmedString),
  genus: Schema.NullOr(NonEmptyTrimmedString),
  growthHabits: Schema.Array(UsdaGrowthHabit),
  durations: Schema.Array(UsdaDuration),
  nativity: Schema.Array(NonEmptyTrimmedString),
  distributionStates: Schema.Array(NonEmptyTrimmedString),
  synonyms: Schema.Array(NonEmptyTrimmedString),
  characteristics: Schema.NullOr(UsdaCharacteristics),
  url: HttpUrl,
  updatedAt: Schema.NullOr(Schema.String),
})

export type UsdaPlant = typeof UsdaPlant.Type

const GROWTH_FORMS_BY_HABIT = {
  TREE: ["TREE"],
  SHRUB: ["SHRUB"],
  SUBSHRUB: ["SHRUB"],
  FORB_HERB: ["HERB"],
  GRAMINOID: ["GRAMINOID"],
  VINE: ["VINE"],
  NONVASCULAR: [],
  LICHENOUS: [],
} as const satisfies {
  readonly [Habit in UsdaGrowthHabit]: ReadonlyArray<PlantGrowthForm>
}

const LIFECYCLES_BY_DURATION = {
  ANNUAL: "ANNUAL",
  BIENNIAL: "BIENNIAL",
  PERENNIAL: "PERENNIAL",
} as const satisfies {
  readonly [Duration in UsdaDuration]: PlantLifecycle
}

const GROWTH_RATES_BY_USDA = {
  SLOW: "SLOW",
  MODERATE: "MODERATE",
  RAPID: "FAST",
} as const satisfies {
  readonly [Rate in UsdaGrowthRate]: PlantGrowthRate
}

/**
 * Closest biological propagation methods. Approximations:
 * - `BARE_ROOT` and `CONTAINER` are nursery stock types rather than propagation methods, so they map to `[]`.
 * - `CUTTINGS` lumps stem and root cuttings (`["STEM_CUTTING", "ROOT_CUTTING"]`).
 * - `CORM` approximates to `BULB`, `SOD` to `DIVISION`, and `SPRIGS` to `OFFSET`.
 */
const PROPAGATION_METHODS_BY_USDA = {
  BARE_ROOT: [],
  BULB: ["BULB"],
  CONTAINER: [],
  CORM: ["BULB"],
  CUTTINGS: ["STEM_CUTTING", "ROOT_CUTTING"],
  SEED: ["SEED"],
  SOD: ["DIVISION"],
  SPRIGS: ["OFFSET"],
  TUBERS: ["TUBER"],
} as const satisfies {
  readonly [Method in UsdaPropagationMethod]: ReadonlyArray<PlantPropagationMethod>
}

export const USDA_PLANTS_ENUM_MAPPING = {
  growthHabit: GROWTH_FORMS_BY_HABIT,
  duration: LIFECYCLES_BY_DURATION,
  growthRate: GROWTH_RATES_BY_USDA,
  propagationMethod: PROPAGATION_METHODS_BY_USDA,
} as const
