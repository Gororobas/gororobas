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
  LoroDocUpdate,
  NonEmptyTrimmedString,
  PlantLifecycle,
  PlantUsageByHumans,
  PlantPropagationMethod,
  PlantPruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  SupportedLanguage,
  TiptapDocument,
  HttpUrl,
} from "@gororobas/domain"
import { Schema, SchemaGetter } from "effect"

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
  LoroDocUpdate,
  NonEmptyTrimmedString,
  PlantLifecycle,
  PlantUsageByHumans,
  PlantPropagationMethod,
  PlantPruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  SupportedLanguage,
  TiptapDocument,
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

export const LoroDocUpdateBase64 = Schema.Uint8ArrayFromBase64.pipe(
  Schema.decodeTo(LoroDocUpdate, {
    decode: SchemaGetter.transform((bytes) => Schema.decodeSync(LoroDocUpdate)(bytes)),
    encode: SchemaGetter.transform((update) => new Uint8Array(update)),
  }),
)

export type LoroDocUpdateBase64 = typeof LoroDocUpdateBase64.Type
