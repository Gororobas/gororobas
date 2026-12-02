import {
  ArticleKind,
  ArticleRegistryEntry,
  ClaimAdded,
  ClaimData,
  ClaimId,
  EdiblePlantPart,
  ExternalDataObserved,
  ExternalObservationId,
  ExternalObservationOutcome,
  FiniteNumberRange,
  GrammaticalGender,
  MediaAssetId,
  NonEmptyTrimmedString,
  NonNegativeIntRange,
  ObservedProviderData,
  PlantLifecycle,
  PlantUsage,
  PlantingMethod,
  ProfileId,
  ProfileRecord,
  SupportedLanguage,
  SyntropediaObservedData,
  SyntropediaPlantId,
  TiptapDocument,
  WikiArticleId,
  WikidataId,
  computeIncrementalArticleTextUpdate,
  formatEntityObservedId,
  insertArticle,
  insertClaimAdded,
  insertExternalObservation,
  insertProfile,
} from "@gororobas/claims-domain"
import type { LoroDocUpdate } from "@gororobas/claims-domain"
import { IdGen, tiptapToText } from "@gororobas/domain"
import {
  Array as EffectArray,
  Clock,
  DateTime,
  Effect,
  FileSystem,
  HashMap,
  HashSet,
  Option,
  Order,
  Path,
  Record,
  Schema,
  Stream,
} from "effect"
import type { JazzDb } from "jazz-tools/effect"
import { JazzBackend } from "jazz-tools/effect/backend"

import { ClaimsServerConfig } from "../config/server-config.js"
import { SyntropediaCatalogService } from "../external-data/syntropedia-catalog-service.js"
import { gelVegetableSyntropediaIds } from "./gel-vegetable-syntropedia-ids.js"

const syntropediaByHandle: HashMap.HashMap<string, string> = HashMap.fromIterable(
  Record.toEntries(gelVegetableSyntropediaIds),
)

const DebugUserJson = Schema.Struct({
  profile: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      handle: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
      bio: Schema.optional(Schema.OptionFromNullOr(Schema.Json)),
      location: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
      photo_gel_id: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
    }),
  ),
})

const DebugTranslation = Schema.Struct({
  origin: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
  commonNames: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Schema.optional(Schema.String),
        grammaticalGender: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
      }),
    ),
  ),
  content: Schema.optional(Schema.OptionFromNullOr(Schema.Json)),
})

const DebugAttributes = Schema.Struct({
  wikidataId: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
  developmentCycleMin: Schema.optional(Schema.OptionFromNullOr(Schema.Finite)),
  developmentCycleMax: Schema.optional(Schema.OptionFromNullOr(Schema.Finite)),
  heightMin: Schema.optional(Schema.OptionFromNullOr(Schema.Finite)),
  heightMax: Schema.optional(Schema.OptionFromNullOr(Schema.Finite)),
  temperatureMin: Schema.optional(Schema.OptionFromNullOr(Schema.Finite)),
  temperatureMax: Schema.optional(Schema.OptionFromNullOr(Schema.Finite)),
  scientificNames: Schema.optional(
    Schema.Array(Schema.Struct({ value: Schema.optional(Schema.String) })),
  ),
  edibleParts: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
  lifecycles: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
  plantingMethods: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
  strata: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
  usage: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
})

const DebugArticleVersion = Schema.Struct({
  actorId: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
  timestamp: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
  article: Schema.optional(
    Schema.Struct({
      attributes: Schema.optional(DebugAttributes),
      translations: Schema.optional(Schema.Record(Schema.String, DebugTranslation)),
    }),
  ),
})

const DebugVegetableJson = Schema.Struct({
  id: Schema.optional(Schema.String),
  photoIds: Schema.optional(Schema.Array(Schema.String)),
  versions: Schema.optional(Schema.Array(DebugArticleVersion)),
})

const DebugCultivarJson = Schema.Struct({
  id: Schema.optional(Schema.String),
  photoIds: Schema.optional(Schema.Array(Schema.String)),
  latest_source: Schema.optional(
    Schema.Struct({
      created_at: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
      handle: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
      names: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
  article: Schema.optional(
    Schema.Struct({
      attributes: Schema.optional(
        Schema.Struct({
          parentPlantId: Schema.optional(Schema.OptionFromNullOr(Schema.String)),
        }),
      ),
    }),
  ),
})

export type GelMigrationStats = {
  readonly profilesMigrated: number
  readonly plantsMigrated: number
  readonly cultivarsMigrated: number
  readonly claimsEmitted: number
  readonly syntropediaObservationsEmitted: number
}

const parseTimestampUtc = (rawOpt: Option.Option<string>, fallbackMs: number): DateTime.Utc =>
  Option.match(rawOpt, {
    onNone: () => DateTime.makeUnsafe(fallbackMs),
    onSome: (raw) => Option.getOrElse(DateTime.make(raw), () => DateTime.makeUnsafe(fallbackMs)),
  })

const streamJsonFile = Effect.fn("GelMigration.streamJsonFile")(function* <
  S extends Schema.Top & { readonly DecodingServices: never },
>(filePath: string, schema: S) {
  const fs = yield* FileSystem.FileSystem
  const content = yield* fs.stream(filePath).pipe(Stream.decodeText(), Stream.mkString)

  return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(content)
})

const emitMigratedClaim = Effect.fn("GelMigration.emitMigratedClaim")(function* (params: {
  readonly authorityDb: JazzDb
  readonly articleId: WikiArticleId
  readonly authorProfileId: Option.Option<ProfileId>
  readonly claimedAt: DateTime.Utc
  readonly data: ClaimData
  readonly claimsCounter: { value: number }
}) {
  const claimId = yield* IdGen.make(ClaimId)

  const claim = ClaimAdded.make({
    claimId,
    articleId: params.articleId,
    claimType: params.data._tag,
    authorProfileId: params.authorProfileId,
    claimedAt: params.claimedAt,
    context: Option.none(),
    note: Option.none(),
    data: params.data,
  })

  yield* insertClaimAdded(params.authorityDb, claim)
  params.claimsCounter.value += 1
})

const recordDiscreteOnce = Effect.fn("GelMigration.recordDiscreteOnce")(function* (params: {
  readonly authorityDb: JazzDb
  readonly articleId: WikiArticleId
  readonly seenKeys: { value: HashSet.HashSet<string> }
  readonly dedupeKey: string
  readonly actor: Option.Option<ProfileId>
  readonly ts: DateTime.Utc
  readonly data: ClaimData
  readonly claimsCounter: { value: number }
}) {
  if (HashSet.has(params.seenKeys.value, params.dedupeKey)) {
    return
  }

  params.seenKeys.value = HashSet.add(params.seenKeys.value, params.dedupeKey)

  yield* emitMigratedClaim({
    authorityDb: params.authorityDb,
    articleId: params.articleId,
    authorProfileId: params.actor,
    claimedAt: params.ts,
    data: params.data,
    claimsCounter: params.claimsCounter,
  })
})

const migrateProfiles = Effect.fn("GelMigration.migrateProfiles")(function* (params: {
  readonly usersDir: string
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const jazzBackend = yield* JazzBackend
  const authorityDb = yield* jazzBackend.authority

  const rawFiles = yield* fs.readDirectory(params.usersDir)

  const userFiles = EffectArray.sort(
    EffectArray.filter(rawFiles, (name) => name.endsWith(".json")),
    Order.String,
  )

  let knownProfileIds = HashSet.empty<string>()
  let profilesMigrated = 0

  yield* Effect.forEach(
    userFiles,
    (filename) =>
      Effect.gen(function* () {
        const parsed = yield* streamJsonFile(path.join(params.usersDir, filename), DebugUserJson)
        const rawProfile = parsed.profile

        if (
          rawProfile === undefined ||
          rawProfile.id === undefined ||
          rawProfile.handle === undefined ||
          rawProfile.name === undefined
        ) {
          return
        }

        const profileIdOpt = Schema.decodeOption(ProfileId)(rawProfile.id)
        const handleOpt = Schema.decodeOption(NonEmptyTrimmedString)(rawProfile.handle)
        const nameOpt = Schema.decodeOption(NonEmptyTrimmedString)(rawProfile.name)

        if (Option.isNone(profileIdOpt) || Option.isNone(handleOpt) || Option.isNone(nameOpt)) {
          return
        }

        const bioOpt = Option.flatMap(rawProfile.bio ?? Option.none(), (doc) =>
          Option.flatMap(Schema.decodeUnknownOption(TiptapDocument)(doc), (tiptap) =>
            Schema.decodeOption(NonEmptyTrimmedString)(tiptapToText(tiptap)),
          ),
        )

        const locationOpt = Option.flatMap(rawProfile.location ?? Option.none(), (loc) =>
          Schema.decodeOption(NonEmptyTrimmedString)(loc),
        )

        const photoOpt = Option.flatMap(rawProfile.photo_gel_id ?? Option.none(), (raw) =>
          Schema.decodeOption(MediaAssetId)(raw),
        )

        const record = ProfileRecord.make({
          profileId: profileIdOpt.value,
          handle: handleOpt.value,
          name: nameOpt.value,
          bio: bioOpt,
          location: locationOpt,
          photoAssetId: photoOpt,
        })

        yield* insertProfile(authorityDb, record)
        yield* jazzBackend.createAccountFor(record.profileId)
        knownProfileIds = HashSet.add(knownProfileIds, record.profileId)
        profilesMigrated += 1
      }),
    { concurrency: 1 },
  )

  return { knownProfileIds, profilesMigrated }
})

const migrateAttributeFlags = Effect.fn("GelMigration.migrateAttributeFlags")(function* <
  SchemaEnum extends Schema.Top & {
    readonly DecodingServices: never
    readonly Encoded: string
  },
>(params: {
  readonly authorityDb: JazzDb
  readonly articleId: WikiArticleId
  readonly actor: Option.Option<ProfileId>
  readonly ts: DateTime.Utc
  readonly seenKeys: { value: HashSet.HashSet<string> }
  readonly claimsCounter: { value: number }
  readonly recordOpt: Option.Option<Readonly<Record<string, boolean>>>
  readonly schema: SchemaEnum
  readonly prefix: string
  readonly build: (value: SchemaEnum["Type"]) => ClaimData
}) {
  if (Option.isNone(params.recordOpt)) {
    return
  }

  yield* Effect.forEach(
    Record.toEntries(params.recordOpt.value),
    ([key, active]) => {
      if (!active) {
        return Effect.void
      }

      return Option.match(Schema.decodeOption(params.schema)(key), {
        onNone: () => Effect.void,
        onSome: (val) =>
          recordDiscreteOnce({
            authorityDb: params.authorityDb,
            articleId: params.articleId,
            seenKeys: params.seenKeys,
            dedupeKey: `${params.prefix}:${String(val)}`,
            actor: params.actor,
            ts: params.ts,
            data: params.build(val),
            claimsCounter: params.claimsCounter,
          }),
      })
    },
    { concurrency: 1 },
  )
})

const migrateAttributeRanges = Effect.fn("GelMigration.migrateAttributeRanges")(function* (params: {
  readonly authorityDb: JazzDb
  readonly articleId: WikiArticleId
  readonly attrs: typeof DebugAttributes.Type
  readonly actor: Option.Option<ProfileId>
  readonly ts: DateTime.Utc
  readonly seenKeys: { value: HashSet.HashSet<string> }
  readonly claimsCounter: { value: number }
}) {
  const heightRange = Schema.decodeOption(FiniteNumberRange)({
    minimum: Option.getOrNull(params.attrs.heightMin ?? Option.none()),
    maximum: Option.getOrNull(params.attrs.heightMax ?? Option.none()),
  })

  if (Option.isSome(heightRange)) {
    yield* recordDiscreteOnce({
      ...params,
      dedupeKey: `HEIGHT:${Option.getOrElse(heightRange.value.minimum, () => "")}..${Option.getOrElse(heightRange.value.maximum, () => "")}`,
      data: ClaimData.cases.HEIGHT_CM.make({ range: heightRange.value }),
    })
  }

  const tempRange = Schema.decodeOption(FiniteNumberRange)({
    minimum: Option.getOrNull(params.attrs.temperatureMin ?? Option.none()),
    maximum: Option.getOrNull(params.attrs.temperatureMax ?? Option.none()),
  })

  if (Option.isSome(tempRange)) {
    yield* recordDiscreteOnce({
      ...params,
      dedupeKey: `TEMP:${Option.getOrElse(tempRange.value.minimum, () => "")}..${Option.getOrElse(tempRange.value.maximum, () => "")}`,
      data: ClaimData.cases.TEMPERATURE_C.make({ range: tempRange.value }),
    })
  }

  const daysRange = Schema.decodeOption(NonNegativeIntRange)({
    minimum: Option.getOrNull(params.attrs.developmentCycleMin ?? Option.none()),
    maximum: Option.getOrNull(params.attrs.developmentCycleMax ?? Option.none()),
  })

  if (Option.isSome(daysRange)) {
    yield* recordDiscreteOnce({
      ...params,
      dedupeKey: `DAYS:${Option.getOrElse(daysRange.value.minimum, () => "")}..${Option.getOrElse(daysRange.value.maximum, () => "")}`,
      data: ClaimData.cases.DAYS_TO_HARVEST.make({ range: daysRange.value }),
    })
  }
})

const migrateVersionAttributes = Effect.fn("GelMigration.migrateVersionAttributes")(
  function* (params: {
    readonly authorityDb: JazzDb
    readonly articleId: WikiArticleId
    readonly attrs: typeof DebugAttributes.Type
    readonly actor: Option.Option<ProfileId>
    readonly ts: DateTime.Utc
    readonly seenKeys: { value: HashSet.HashSet<string> }
    readonly claimsCounter: { value: number }
  }) {
    const widOpt = Option.flatMap(params.attrs.wikidataId ?? Option.none(), (id) =>
      Schema.decodeOption(WikidataId)(id),
    )

    if (Option.isSome(widOpt)) {
      yield* recordDiscreteOnce({
        ...params,
        dedupeKey: `WIKIDATA:${widOpt.value}`,
        data: ClaimData.cases.WIKIDATA_ID.make({ wikidataId: widOpt.value }),
      })
    }

    yield* Effect.forEach(
      params.attrs.scientificNames ?? [],
      (sci) =>
        Option.match(Schema.decodeOption(NonEmptyTrimmedString)(sci.value ?? ""), {
          onNone: () => Effect.void,
          onSome: (val) =>
            recordDiscreteOnce({
              ...params,
              dedupeKey: `SCI:${val.toLowerCase()}`,
              data: ClaimData.cases.SCIENTIFIC_NAME.make({ value: val }),
            }),
        }),
      { concurrency: 1 },
    )

    yield* migrateAttributeFlags({
      ...params,
      recordOpt: Option.fromNullishOr(params.attrs.strata),
      schema: ClaimData.cases.STRATUM.fields.value,
      prefix: "STRATUM",
      build: (value) => ClaimData.cases.STRATUM.make({ value }),
    })

    yield* migrateAttributeFlags({
      ...params,
      recordOpt: Option.fromNullishOr(params.attrs.lifecycles),
      schema: PlantLifecycle,
      prefix: "LIFECYCLE",
      build: (value) => ClaimData.cases.LIFECYCLE.make({ value }),
    })

    yield* migrateAttributeFlags({
      ...params,
      recordOpt: Option.fromNullishOr(params.attrs.plantingMethods),
      schema: PlantingMethod,
      prefix: "PLANTING",
      build: (value) => ClaimData.cases.PLANTING_METHOD.make({ value }),
    })

    yield* migrateAttributeFlags({
      ...params,
      recordOpt: Option.fromNullishOr(params.attrs.edibleParts),
      schema: EdiblePlantPart,
      prefix: "EDIBLE",
      build: (value) => ClaimData.cases.EDIBLE_PART.make({ value }),
    })

    yield* migrateAttributeFlags({
      ...params,
      recordOpt: Option.fromNullishOr(params.attrs.usage),
      schema: PlantUsage,
      prefix: "USAGE",
      build: (value) => ClaimData.cases.PLANT_USAGE.make({ value }),
    })

    yield* migrateAttributeRanges(params)
  },
)

const migrateVersionTranslations = Effect.fn("GelMigration.migrateVersionTranslations")(
  function* (params: {
    readonly authorityDb: JazzDb
    readonly articleId: WikiArticleId
    readonly translations: Readonly<Record<string, typeof DebugTranslation.Type>>
    readonly actor: Option.Option<ProfileId>
    readonly ts: DateTime.Utc
    readonly seenKeys: { value: HashSet.HashSet<string> }
    readonly textUpdatesRef: { value: HashMap.HashMap<string, ReadonlyArray<LoroDocUpdate>> }
    readonly claimsCounter: { value: number }
  }) {
    yield* Effect.forEach(
      SupportedLanguage.literals,
      (langKey) =>
        Effect.gen(function* () {
          const tr = params.translations[langKey]

          if (tr === undefined) {
            return
          }

          yield* Effect.forEach(
            tr.commonNames ?? [],
            (nameItem) => {
              const valOpt = Schema.decodeOption(NonEmptyTrimmedString)(nameItem.name ?? "")

              if (Option.isNone(valOpt) || valOpt.value.length < 2) {
                return Effect.void
              }

              const genderOpt = Option.flatMap(nameItem.grammaticalGender ?? Option.none(), (g) =>
                Schema.decodeUnknownOption(GrammaticalGender)(g),
              )

              return recordDiscreteOnce({
                ...params,
                dedupeKey: `NAME:${langKey}:${valOpt.value.toLowerCase()}`,
                data: ClaimData.cases.NAME.make({
                  language: langKey,
                  value: valOpt.value,
                  gender: genderOpt,
                }),
              })
            },
            { concurrency: 1 },
          )

          const originOpt = Option.flatMap(tr.origin ?? Option.none(), (orig) =>
            Schema.decodeOption(NonEmptyTrimmedString)(orig),
          )

          if (Option.isSome(originOpt)) {
            yield* recordDiscreteOnce({
              ...params,
              dedupeKey: `ORIGIN:${langKey}:${originOpt.value.toLowerCase()}`,
              data: ClaimData.cases.ORIGIN_TEXT.make({
                language: langKey,
                value: originOpt.value,
              }),
            })
          }

          const rawContentOpt = tr.content ?? Option.none()

          if (Option.isSome(rawContentOpt)) {
            const tiptapOpt = Schema.decodeUnknownOption(TiptapDocument)(rawContentOpt.value)

            if (Option.isSome(tiptapOpt)) {
              const prev = Option.getOrElse(
                HashMap.get(params.textUpdatesRef.value, langKey),
                () => [],
              )

              const updateOpt = computeIncrementalArticleTextUpdate(prev, tiptapOpt.value)

              if (Option.isSome(updateOpt)) {
                params.textUpdatesRef.value = HashMap.set(params.textUpdatesRef.value, langKey, [
                  ...prev,
                  updateOpt.value,
                ])

                yield* emitMigratedClaim({
                  authorityDb: params.authorityDb,
                  articleId: params.articleId,
                  authorProfileId: params.actor,
                  claimedAt: params.ts,
                  data: ClaimData.cases.ARTICLE_TEXT.make({
                    language: langKey,
                    loroUpdate: updateOpt.value,
                  }),
                  claimsCounter: params.claimsCounter,
                })
              }
            }
          }
        }),
      { concurrency: 1 },
    )
  },
)

type SyntropediaFinder = (
  plantId: SyntropediaPlantId,
) => Effect.Effect<Option.Option<SyntropediaObservedData>>

const migrateOneVegetable = Effect.fn("GelMigration.migrateOneVegetable")(function* (params: {
  readonly filePath: string
  readonly handle: string
  readonly authorityDb: JazzDb
  readonly knownProfileIds: HashSet.HashSet<string>
  readonly findSyntropediaById: SyntropediaFinder
  readonly claimsCounter: { value: number }
}) {
  const veg = yield* streamJsonFile(params.filePath, DebugVegetableJson)
  const articleIdOpt = Schema.decodeOption(WikiArticleId)(veg.id ?? "")

  if (Option.isNone(articleIdOpt)) {
    return { plantCount: 0, syntCount: 0 }
  }

  const articleId = articleIdOpt.value
  const versions = veg.versions ?? []

  const firstTs = parseTimestampUtc(versions[0]?.timestamp ?? Option.none(), 1_716_493_493_000)

  yield* insertArticle(
    params.authorityDb,
    ArticleRegistryEntry.make({
      articleId,
      kind: ArticleKind.literals[0],
      legacyHandle: Schema.decodeOption(NonEmptyTrimmedString)(params.handle),
      createdAt: firstTs,
    }),
  )

  const seenKeys = { value: HashSet.empty<string>() }
  const textUpdatesRef = { value: HashMap.empty<string, ReadonlyArray<LoroDocUpdate>>() }

  yield* Effect.forEach(
    versions,
    (version, versionIndex) =>
      Effect.gen(function* () {
        const actor = Option.flatMap(version.actorId ?? Option.none(), (id) =>
          HashSet.has(params.knownProfileIds, id)
            ? Schema.decodeOption(ProfileId)(id)
            : Option.none(),
        )

        const ts = parseTimestampUtc(
          version.timestamp ?? Option.none(),
          1_716_493_493_000 + versionIndex * 1000,
        )

        const attrs = version.article?.attributes

        if (attrs !== undefined) {
          yield* migrateVersionAttributes({
            authorityDb: params.authorityDb,
            articleId,
            attrs,
            actor,
            ts,
            seenKeys,
            claimsCounter: params.claimsCounter,
          })
        }

        const translations = version.article?.translations ?? {}

        yield* migrateVersionTranslations({
          authorityDb: params.authorityDb,
          articleId,
          translations,
          actor,
          ts,
          seenKeys,
          textUpdatesRef,
          claimsCounter: params.claimsCounter,
        })
      }),
    { concurrency: 1 },
  )

  yield* Effect.forEach(
    veg.photoIds ?? [],
    (rawPhotoId, index) =>
      Option.match(Schema.decodeOption(MediaAssetId)(rawPhotoId), {
        onNone: () => Effect.void,
        onSome: (mediaAssetId) =>
          emitMigratedClaim({
            authorityDb: params.authorityDb,
            articleId,
            authorProfileId: Option.none(),
            claimedAt: firstTs,
            data: ClaimData.cases.PHOTO.make({ mediaAssetId, orderIndex: index }),
            claimsCounter: params.claimsCounter,
          }),
      }),
    { concurrency: 1 },
  )

  const syntCount = yield* Option.match(
    Option.flatMap(HashMap.get(syntropediaByHandle, params.handle), (rawId) =>
      Schema.decodeOption(SyntropediaPlantId)(rawId),
    ),
    {
      onNone: () => Effect.succeed(0),
      onSome: (syntropediaPlantId) =>
        Effect.gen(function* () {
          yield* emitMigratedClaim({
            authorityDb: params.authorityDb,
            articleId,
            authorProfileId: Option.none(),
            claimedAt: firstTs,
            data: ClaimData.cases.SYNTROPEDIA_PLANT_ID.make({ syntropediaPlantId }),
            claimsCounter: params.claimsCounter,
          })

          const plantDataOpt = yield* params.findSyntropediaById(syntropediaPlantId)

          if (Option.isNone(plantDataOpt)) {
            return 0
          }

          const nowMs = yield* Clock.currentTimeMillis
          const observationId = yield* IdGen.make(ExternalObservationId)

          const observation = ExternalDataObserved.make({
            observationId,
            articleId,
            provider: "SYNTROPEDIA",
            entityObservedId: formatEntityObservedId({ articleId, provider: "SYNTROPEDIA" }),
            observedAt: DateTime.makeUnsafe(nowMs),
            outcome: ExternalObservationOutcome.cases.SUCCESS.make({
              data: ObservedProviderData.cases.SYNTROPEDIA.make({
                payload: plantDataOpt.value,
              }),
            }),
          })

          yield* insertExternalObservation(params.authorityDb, observation)

          return 1
        }),
    },
  )

  return { plantCount: 1, syntCount }
})

const migrateOneCultivar = Effect.fn("GelMigration.migrateOneCultivar")(function* (params: {
  readonly filePath: string
  readonly filename: string
  readonly authorityDb: JazzDb
  readonly claimsCounter: { value: number }
}) {
  const cv = yield* streamJsonFile(params.filePath, DebugCultivarJson)
  const articleIdOpt = Schema.decodeOption(WikiArticleId)(cv.id ?? "")

  if (Option.isNone(articleIdOpt)) {
    return 0
  }

  const articleId = articleIdOpt.value

  const handle = Option.getOrElse(cv.latest_source?.handle ?? Option.none(), () =>
    params.filename.replace(/\.json$/, ""),
  )

  const createdAt = parseTimestampUtc(
    cv.latest_source?.created_at ?? Option.none(),
    1_716_493_502_000,
  )

  yield* insertArticle(
    params.authorityDb,
    ArticleRegistryEntry.make({
      articleId,
      kind: ArticleKind.literals[1],
      legacyHandle: Schema.decodeOption(NonEmptyTrimmedString)(handle),
      createdAt,
    }),
  )

  const parentOpt = Option.flatMap(cv.article?.attributes?.parentPlantId ?? Option.none(), (id) =>
    Schema.decodeOption(WikiArticleId)(id),
  )

  if (Option.isSome(parentOpt)) {
    yield* emitMigratedClaim({
      authorityDb: params.authorityDb,
      articleId,
      authorProfileId: Option.none(),
      claimedAt: createdAt,
      data: ClaimData.cases.CULTIVAR_OF.make({ parentArticleId: parentOpt.value }),
      claimsCounter: params.claimsCounter,
    })
  }

  yield* Effect.forEach(
    cv.latest_source?.names ?? [],
    (name) => {
      const nameOpt = Schema.decodeOption(NonEmptyTrimmedString)(name)

      if (Option.isNone(nameOpt) || nameOpt.value.length < 2) {
        return Effect.void
      }

      return emitMigratedClaim({
        authorityDb: params.authorityDb,
        articleId,
        authorProfileId: Option.none(),
        claimedAt: createdAt,
        data: ClaimData.cases.NAME.make({
          language: "pt",
          value: nameOpt.value,
          gender: Option.none(),
        }),
        claimsCounter: params.claimsCounter,
      })
    },
    { concurrency: 1 },
  )

  yield* Effect.forEach(
    cv.photoIds ?? [],
    (rawPhotoId, idx) =>
      Option.match(Schema.decodeOption(MediaAssetId)(rawPhotoId), {
        onNone: () => Effect.void,
        onSome: (mediaAssetId) =>
          emitMigratedClaim({
            authorityDb: params.authorityDb,
            articleId,
            authorProfileId: Option.none(),
            claimedAt: createdAt,
            data: ClaimData.cases.PHOTO.make({ mediaAssetId, orderIndex: idx }),
            claimsCounter: params.claimsCounter,
          }),
      }),
    { concurrency: 1 },
  )

  return 1
})

export const migrateGelToJazz = Effect.fn("GelMigration.migrateGelToJazz")(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const config = yield* ClaimsServerConfig
  const jazzBackend = yield* JazzBackend
  const syntropedia = yield* SyntropediaCatalogService
  const authorityDb = yield* jazzBackend.authority

  const { knownProfileIds, profilesMigrated } = yield* migrateProfiles({
    usersDir: path.join(config.gelDebugDir, "users"),
  })

  const claimsCounter = { value: 0 }

  const vegDir = path.join(config.gelDebugDir, "vegetables")

  const vegFiles = EffectArray.sort(
    EffectArray.filter(yield* fs.readDirectory(vegDir), (name) => name.endsWith(".json")),
    Order.String,
  )

  const vegResults = yield* Effect.forEach(
    vegFiles,
    (filename) =>
      migrateOneVegetable({
        filePath: path.join(vegDir, filename),
        handle: filename.replace(/\.json$/, ""),
        authorityDb,
        knownProfileIds,
        findSyntropediaById: syntropedia.findById,
        claimsCounter,
      }),
    { concurrency: 1 },
  )

  const plantsMigrated = EffectArray.reduce(vegResults, 0, (sum, r) => sum + r.plantCount)

  const syntropediaObservationsEmitted = EffectArray.reduce(
    vegResults,
    0,
    (sum, r) => sum + r.syntCount,
  )

  const cvDir = path.join(config.gelDebugDir, "cultivars")

  const cvFiles = EffectArray.sort(
    EffectArray.filter(yield* fs.readDirectory(cvDir), (name) => name.endsWith(".json")),
    Order.String,
  )

  const cvResults = yield* Effect.forEach(
    cvFiles,
    (filename) =>
      migrateOneCultivar({
        filePath: path.join(cvDir, filename),
        filename,
        authorityDb,
        claimsCounter,
      }),
    { concurrency: 1 },
  )

  const cultivarsMigrated = EffectArray.reduce(cvResults, 0, (sum, count) => sum + count)

  return {
    profilesMigrated,
    plantsMigrated,
    cultivarsMigrated,
    claimsEmitted: claimsCounter.value,
    syntropediaObservationsEmitted,
  } satisfies GelMigrationStats
})
