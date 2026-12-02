import {
  AgroforestryStratum,
  ClimateZone,
  CrownForm,
  GrowthForm,
  GrowthRate,
  LeafPersistence,
  NonEmptyTrimmedString,
  PlantUsage,
  PlantingMethod,
  PruningResponse,
  SeedStorageBehavior,
  SuccessionalGroup,
  SyntropediaObservedData,
  SyntropediaPlantId,
  UrlAsString,
} from "@gororobas/claims-domain"
import {
  Array as EffectArray,
  Context,
  Effect,
  FileSystem,
  HashMap,
  Layer,
  Option,
  Predicate,
  Record,
  Result,
  Schema,
  Stream,
} from "effect"

import { ClaimsServerConfig } from "../config/server-config.js"

const SyntropediaRange = Schema.Struct({
  min: Schema.Finite,
  max: Schema.Finite,
})

const RawSyntropediaPlant = Schema.Struct({
  id: Schema.String,
  scientificName: Schema.String,
  scientificNameSynonyms: Schema.optional(Schema.Array(Schema.String)),
  family: Schema.OptionFromNullOr(Schema.String),
  names: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  strata: Schema.Array(Schema.String),
  successionalGroup: Schema.OptionFromNullOr(Schema.String),
  growthForm: Schema.OptionFromNullOr(Schema.String),
  growthRate: Schema.OptionFromNullOr(Schema.String),
  pruningResponse: Schema.OptionFromNullOr(Schema.String),
  leafPersistence: Schema.OptionFromNullOr(Schema.String),
  heightInMeters: Schema.OptionFromNullOr(SyntropediaRange),
  crownDiameterInMeters: Schema.OptionFromNullOr(SyntropediaRange),
  climateZones: Schema.Array(Schema.String),
  seedStorageBehavior: Schema.OptionFromNullOr(Schema.String),
  functions: Schema.Array(Schema.String),
  propagationMethods: Schema.Array(Schema.String),
  hasToxicityWarning: Schema.Boolean,
})

const RawSyntropediaDump = Schema.Struct({
  source: Schema.String,
  plants: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
})

const plantingMethodLookup = {
  SEEDS: "SEED",
  SEED: "SEED",
  CUTTINGS: "STEM_CUTTING",
  STEM_CUTTING: "STEM_CUTTING",
  GRAFTING: "GRAFT",
  GRAFT: "GRAFT",
  RHIZOME: "RHIZOME",
  RHIZOMES: "RHIZOME",
  TUBER: "TUBER",
  TUBERS: "TUBER",
  SEEDLING: "SEEDLING",
  SEEDLINGS: "SEEDLING",
} as const satisfies Record<string, PlantingMethod>

const usageLookup = {
  HUMAN_NUTRITION: "HUMAN_FEED",
  HUMAN_FEED: "HUMAN_FEED",
  ANIMAL_FEED: "ANIMAL_FEED",
  FODDER: "ANIMAL_FEED",
  CONSTRUCTION: "CONSTRUCTION",
  TIMBER: "CONSTRUCTION",
  BIOMASS: "ORGANIC_MATTER",
  MULCH: "ORGANIC_MATTER",
  ORGANIC_MATTER: "ORGANIC_MATTER",
  MEDICINAL: "MEDICINAL",
  COSMETIC: "COSMETIC",
  ORNAMENTAL: "ORNAMENTAL",
  RITUALISTIC: "RITUALISTIC",
  ECOSYSTEM_SERVICE: "ECOSYSTEM_SERVICE",
  NITROGEN_FIXATION: "ECOSYSTEM_SERVICE",
  POLLINATOR_SUPPORT: "ECOSYSTEM_SERVICE",
  SOIL_CONSERVATION: "ECOSYSTEM_SERVICE",
  PIONEER: "ECOSYSTEM_SERVICE",
} as const satisfies Record<string, PlantUsage>

const plantingLookupMap: HashMap.HashMap<string, PlantingMethod> = HashMap.fromIterable(
  Record.toEntries(plantingMethodLookup),
)

const usageLookupMap: HashMap.HashMap<string, PlantUsage> = HashMap.fromIterable(
  Record.toEntries(usageLookup),
)

const decodeEnumOption = <
  S extends Schema.Top & { readonly DecodingServices: never; readonly Encoded: string },
>(
  schema: S,
  rawValue: Schema.Json,
): Option.Option<S["Type"]> =>
  Predicate.isString(rawValue) ? Schema.decodeOption(schema)(rawValue) : Option.none()

const decodeMetersToCmRange = (
  rangeOption: Option.Option<typeof SyntropediaRange.Type>,
): Option.Option<{ readonly minimum: number; readonly maximum: number }> =>
  Option.map(rangeOption, ({ min, max }) => ({
    minimum: Math.round(Math.min(min, max) * 100),
    maximum: Math.round(Math.max(min, max) * 100),
  }))

const sanitizeRawNames = (
  names: Readonly<Record<string, ReadonlyArray<string>>>,
): Readonly<Record<string, ReadonlyArray<NonEmptyTrimmedString>>> =>
  Record.map(names, (entries) =>
    EffectArray.filterMap(entries, (name) =>
      Option.match(Schema.decodeOption(NonEmptyTrimmedString)(name), {
        onNone: () => Result.failVoid,
        onSome: Result.succeed,
      }),
    ),
  )

const convertTraitsForPlant = (
  raw: typeof RawSyntropediaPlant.Type,
  rawObject: Schema.JsonObject,
) => {
  const rawCrownForm = rawObject["crownShape"]

  const crownForm =
    rawCrownForm === undefined ? Option.none() : decodeEnumOption(CrownForm, rawCrownForm)

  const strata = EffectArray.filterMap(raw.strata, (item) =>
    Result.fromOption(decodeEnumOption(AgroforestryStratum, item), () => undefined),
  )

  const climateZones = EffectArray.filterMap(raw.climateZones, (item) =>
    Result.fromOption(decodeEnumOption(ClimateZone, item), () => undefined),
  )

  const plantingMethods = EffectArray.dedupe(
    EffectArray.filterMap(raw.propagationMethods, (method) =>
      Result.fromOption(HashMap.get(plantingLookupMap, method), () => undefined),
    ),
  )

  const usages = EffectArray.dedupe(
    EffectArray.filterMap(raw.functions, (fnName) =>
      Result.fromOption(HashMap.get(usageLookupMap, fnName), () => undefined),
    ),
  )

  return {
    crownForm,
    strata,
    climateZones,
    plantingMethods,
    usages,
  }
}

const convertRawSyntropediaPlant = (
  baseUrl: string,
  rawObject: Schema.JsonObject,
): Option.Option<SyntropediaObservedData> => {
  // oxlint-disable-next-line custom-lint-rules/no-schema-decode-unknown -- Raw JSON record loaded from local syntropedia-plants.json fixture.
  const parsed = Schema.decodeUnknownOption(RawSyntropediaPlant)(rawObject)

  if (Option.isNone(parsed)) {
    return Option.none()
  }

  const raw = parsed.value
  const syntropediaPlantId = Schema.decodeOption(SyntropediaPlantId)(raw.id)
  const scientificName = Schema.decodeOption(NonEmptyTrimmedString)(raw.scientificName)

  const sourceUrl = Schema.decodeOption(UrlAsString)(
    `${baseUrl}/plant/${encodeURIComponent(raw.id)}`,
  )

  if (
    Option.isNone(syntropediaPlantId) ||
    Option.isNone(scientificName) ||
    Option.isNone(sourceUrl)
  ) {
    return Option.none()
  }

  const scientificNameSynonyms = EffectArray.filterMap(raw.scientificNameSynonyms ?? [], (item) =>
    Option.match(Schema.decodeOption(NonEmptyTrimmedString)(item), {
      onNone: () => Result.failVoid,
      onSome: Result.succeed,
    }),
  )

  const traits = convertTraitsForPlant(raw, rawObject)

  return Option.some(
    SyntropediaObservedData.make({
      syntropediaPlantId: syntropediaPlantId.value,
      sourceUrl: sourceUrl.value,
      scientificName: scientificName.value,
      scientificNameSynonyms,
      family: Option.flatMap(raw.family, (value) =>
        Schema.decodeOption(NonEmptyTrimmedString)(value),
      ),
      names: sanitizeRawNames(raw.names),
      strata: traits.strata,
      successionalGroup: Option.flatMap(raw.successionalGroup, (value) =>
        decodeEnumOption(SuccessionalGroup, value),
      ),
      growthForm: Option.flatMap(raw.growthForm, (value) => decodeEnumOption(GrowthForm, value)),
      growthRate: Option.flatMap(raw.growthRate, (value) => decodeEnumOption(GrowthRate, value)),
      pruningResponse: Option.flatMap(raw.pruningResponse, (value) =>
        decodeEnumOption(PruningResponse, value),
      ),
      leafPersistence: Option.flatMap(raw.leafPersistence, (value) =>
        decodeEnumOption(LeafPersistence, value),
      ),
      heightCmRange: decodeMetersToCmRange(raw.heightInMeters),
      crownDiameterCmRange: decodeMetersToCmRange(raw.crownDiameterInMeters),
      crownForm: traits.crownForm,
      climateZones: traits.climateZones,
      seedStorageBehavior: Option.flatMap(raw.seedStorageBehavior, (value) =>
        decodeEnumOption(SeedStorageBehavior, value),
      ),
      usages: traits.usages,
      plantingMethods: traits.plantingMethods,
      edibleParts: [],
      daysToHarvest: Option.none(),
      hasToxicityWarning: raw.hasToxicityWarning,
    }),
  )
}

export class SyntropediaCatalogService extends Context.Service<
  SyntropediaCatalogService,
  {
    readonly findById: (
      plantId: SyntropediaPlantId,
    ) => Effect.Effect<Option.Option<SyntropediaObservedData>>
  }
>()("claims-server/SyntropediaCatalogService") {
  static readonly make = Effect.fn("SyntropediaCatalogService.make")(function* () {
    const fs = yield* FileSystem.FileSystem
    const config = yield* ClaimsServerConfig

    const existsOutcome = yield* Effect.result(fs.exists(config.syntropediaPath))
    const exists = Result.isSuccess(existsOutcome) && existsOutcome.success

    const loadCatalog = Effect.fn("SyntropediaCatalogService.loadCatalog")(function* () {
      if (!exists) {
        return HashMap.empty<SyntropediaPlantId, SyntropediaObservedData>()
      }

      const content = yield* fs
        .stream(config.syntropediaPath)
        .pipe(Stream.decodeText(), Stream.mkString)

      const parsedDump = yield* Schema.decodeEffect(Schema.fromJsonString(RawSyntropediaDump))(
        content,
      )

      return EffectArray.reduce(
        parsedDump.plants,
        HashMap.empty<SyntropediaPlantId, SyntropediaObservedData>(),
        (acc, plantObj) =>
          Option.match(convertRawSyntropediaPlant(parsedDump.source, plantObj), {
            onNone: () => acc,
            onSome: (converted) => HashMap.set(acc, converted.syntropediaPlantId, converted),
          }),
      )
    })

    const loadOutcome = yield* Effect.result(loadCatalog())

    const byId = Result.isSuccess(loadOutcome)
      ? loadOutcome.success
      : HashMap.empty<SyntropediaPlantId, SyntropediaObservedData>()

    const findById = (plantId: SyntropediaPlantId) => Effect.succeed(HashMap.get(byId, plantId))

    return { findById }
  })

  static readonly layer = Layer.effect(this, this.make())
}
