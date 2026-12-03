import * as GororobasDomain from "@gororobas/domain"
import {
  AgroforestryStratum,
  ClimateZone,
  EdiblePlantPart,
  GrammaticalGender,
  GrowthForm,
  GrowthRate,
  IntNonNegative,
  LeafPersistence,
  LoroDocUpdate,
  NonEmptyTrimmedString,
  PlantLifecycle,
  PlantUsage,
  PlantPropagationMethod,
  PruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  SupportedLanguage,
  TiptapDocument,
  UrlAsString,
} from "@gororobas/domain"
import { Schema, SchemaGetter } from "effect"

export const CrownForm = GororobasDomain.CrownShape

export type CrownForm = typeof CrownForm.Type

export {
  AgroforestryStratum,
  ClimateZone,
  EdiblePlantPart,
  GrammaticalGender,
  GrowthForm,
  GrowthRate,
  IntNonNegative,
  LeafPersistence,
  LoroDocUpdate,
  NonEmptyTrimmedString,
  PlantLifecycle,
  PlantUsage,
  PlantPropagationMethod,
  PruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  SupportedLanguage,
  TiptapDocument,
  UrlAsString,
}

export type NonEmptyTrimmedString = typeof NonEmptyTrimmedString.Type

export type UrlAsString = typeof UrlAsString.Type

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
