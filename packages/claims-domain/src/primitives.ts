import * as GororobasDomain from "@gororobas/domain"
import {
  AgroforestryStratum,
  ClimateZone,
  EdiblePlantPart,
  GrammaticalGender,
  PlantGrowthForm,
  PlantGrowthRate,
  IntNonNegative,
  LeafPersistence,
  NonEmptyTrimmedString,
  PlantLifecycle,
  PlantUsageByHumans,
  PlantPropagationMethod,
  PlantPruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  SupportedLanguage,
  HttpUrl,
} from "@gororobas/domain"
import { Schema } from "effect"

export const CrownForm = GororobasDomain.TreeCrownShape

export type CrownForm = typeof CrownForm.Type

export {
  AgroforestryStratum,
  ClimateZone,
  EdiblePlantPart,
  GrammaticalGender,
  PlantGrowthForm,
  PlantGrowthRate,
  IntNonNegative,
  LeafPersistence,
  NonEmptyTrimmedString,
  PlantLifecycle,
  PlantUsageByHumans,
  PlantPropagationMethod,
  PlantPruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  SupportedLanguage,
  HttpUrl,
}

export type NonEmptyTrimmedString = typeof NonEmptyTrimmedString.Type

export type HttpUrl = typeof HttpUrl.Type

export const ArticleKind = Schema.Literals(["PLANT", "PLANT_CULTIVAR"])

export type ArticleKind = typeof ArticleKind.Type

export const UtcTimestamp = Schema.DateTimeUtcFromMillis

export type UtcTimestamp = typeof UtcTimestamp.Type

/**
 * One-way trimming decode transform accepting real 2+ char plant names ("uva", "ipê", "chá").
 */
export const ClaimNameString = Schema.Trim.check(Schema.isMinLength(2), Schema.isMaxLength(200))

export type ClaimNameString = typeof ClaimNameString.Type
