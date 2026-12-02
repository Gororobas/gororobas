import {
  Array as EffectArray,
  DateTime,
  HashMap,
  Option,
  Order,
  Record,
  Result,
  Schema,
  String as EffectString,
} from "effect"

import {
  ClaimAdded,
  ClaimContext,
  ClaimData,
  FiniteNumberRange,
  NonNegativeIntRange,
} from "../claims.js"
import {
  ExternalDataObserved,
  GbifObservedData,
  GbifTaxonClassificationNode,
  ObservedProviderData,
  SyntropediaObservedData,
  WikidataObservedData,
  observationSuccessData,
} from "../external-data.js"
import {
  ClaimId,
  ExternalObservationId,
  ExternalProvider,
  ProfileId,
  WikiArticleId,
} from "../ids.js"
import {
  NonEmptyTrimmedString,
  PruningResponse,
  SupportedLanguage,
  UrlAsString,
  UtcTimestamp,
} from "../primitives.js"

export const ClaimProvenance = Schema.Struct({
  profileId: Schema.OptionFromNullOr(ProfileId),
  claimId: ClaimId,
  claimedAt: UtcTimestamp,
  note: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  context: Schema.OptionFromNullOr(ClaimContext),
})

export type ClaimProvenance = typeof ClaimProvenance.Type

export const ExternalProvenance = Schema.Struct({
  provider: ExternalProvider,
  observationId: ExternalObservationId,
  observedAt: UtcTimestamp,
  sourceUrl: UrlAsString,
})

export type ExternalProvenance = typeof ExternalProvenance.Type

export const ValueSource = Schema.TaggedUnion({
  CLAIM: { provenance: ClaimProvenance },
  EXTERNAL: { provenance: ExternalProvenance },
})

export type ValueSource = typeof ValueSource.Type

export type SourcedValue<Value> = {
  readonly value: Value
  readonly sources: ReadonlyArray<ValueSource>
}

export type LocalizedNameProjection = {
  readonly name: NonEmptyTrimmedString
  readonly language: string
  readonly gender: Option.Option<string>
  readonly sources: ReadonlyArray<ValueSource>
}

export type PruningResponseProjection = {
  readonly response: PruningResponse
  readonly seasonNote: Option.Option<NonEmptyTrimmedString>
  readonly sources: ReadonlyArray<ValueSource>
}

export type PhotoMediaProjection = {
  readonly url: string
  readonly caption: Option.Option<NonEmptyTrimmedString>
  readonly credit: Option.Option<NonEmptyTrimmedString>
  readonly sources: ReadonlyArray<ValueSource>
}

export type ExternalLinkProjection = {
  readonly label: string
  readonly url: UrlAsString
  readonly provider: ExternalProvider
}

export type TaxonomyProjection = {
  readonly family: Option.Option<NonEmptyTrimmedString>
  readonly classification: ReadonlyArray<GbifTaxonClassificationNode>
  readonly sources: ReadonlyArray<ValueSource>
}

const claimToValueSource = (claim: ClaimAdded): ValueSource =>
  ValueSource.cases.CLAIM.make({
    provenance: ClaimProvenance.make({
      profileId: claim.authorProfileId,
      claimId: claim.claimId,
      claimedAt: claim.claimedAt,
      note: claim.note,
      context: claim.context,
    }),
  })

const observationToValueSource = (
  observation: ExternalDataObserved,
  sourceUrl: UrlAsString,
): ValueSource =>
  ValueSource.cases.EXTERNAL.make({
    provenance: ExternalProvenance.make({
      provider: observation.provider,
      observationId: observation.observationId,
      observedAt: observation.observedAt,
      sourceUrl,
    }),
  })

const normalizeNameKey = (value: string, language: string): string =>
  `${language.toLowerCase()}::${value.trim().toLowerCase()}`

const appendSourcedEntry = <Value>(
  map: HashMap.HashMap<string, SourcedValue<Value>>,
  entry: {
    readonly key: string
    readonly value: Value
    readonly source: ValueSource
  },
): HashMap.HashMap<string, SourcedValue<Value>> =>
  Option.match(HashMap.get(map, entry.key), {
    onNone: () => HashMap.set(map, entry.key, { value: entry.value, sources: [entry.source] }),
    onSome: (existing) =>
      HashMap.set(map, entry.key, {
        value: existing.value,
        sources: [...existing.sources, entry.source],
      }),
  })

export type MergeSourcedValuesInput<Value> = {
  readonly claimEntries: ReadonlyArray<{ readonly claim: ClaimAdded; readonly value: Value }>
  readonly externalEntries: ReadonlyArray<{
    readonly observation: ExternalDataObserved
    readonly sourceUrl: UrlAsString
    readonly values: ReadonlyArray<Value>
  }>
  readonly keyOf: (value: Value) => string
}

/**
 * Merge community claims and external observation items by value identity, preserving every provenance source.
 */
export const mergeSourcedValues = <Value>(
  input: MergeSourcedValuesInput<Value>,
): ReadonlyArray<SourcedValue<Value>> => {
  const afterClaims = EffectArray.reduce(
    input.claimEntries,
    HashMap.empty<string, SourcedValue<Value>>(),
    (map, { claim, value }) =>
      appendSourcedEntry(map, {
        key: input.keyOf(value),
        value,
        source: claimToValueSource(claim),
      }),
  )

  const afterExternal = EffectArray.reduce(
    input.externalEntries,
    afterClaims,
    (map, { observation, sourceUrl, values }) => {
      const source = observationToValueSource(observation, sourceUrl)

      return EffectArray.reduce(values, map, (inner, value) =>
        appendSourcedEntry(inner, {
          key: input.keyOf(value),
          value,
          source,
        }),
      )
    },
  )

  return EffectArray.fromIterable(HashMap.values(afterExternal))
}

const appendLocalizedName = (
  byKey: HashMap.HashMap<string, LocalizedNameProjection>,
  entry: {
    readonly name: NonEmptyTrimmedString
    readonly language: string
    readonly gender: Option.Option<string>
    readonly source: ValueSource
  },
): HashMap.HashMap<string, LocalizedNameProjection> => {
  const key = normalizeNameKey(entry.name, entry.language)

  return Option.match(HashMap.get(byKey, key), {
    onNone: () =>
      HashMap.set(byKey, key, {
        name: entry.name,
        language: entry.language,
        gender: entry.gender,
        sources: [entry.source],
      }),
    onSome: (existing) =>
      HashMap.set(byKey, key, {
        name: existing.name,
        language: existing.language,
        gender: Option.isSome(existing.gender) ? existing.gender : entry.gender,
        sources: [...existing.sources, entry.source],
      }),
  })
}

const collectSyntropediaNameCandidates = (
  observation: ExternalDataObserved,
  payload: SyntropediaObservedData,
): ReadonlyArray<{
  readonly name: NonEmptyTrimmedString
  readonly language: string
  readonly gender: Option.Option<string>
  readonly source: ValueSource
}> => {
  const source = observationToValueSource(observation, payload.sourceUrl)

  return EffectArray.flatMap(Record.toEntries(payload.names), ([language, nameList]) =>
    EffectArray.filterMap(nameList, (rawName) =>
      Option.match(Schema.decodeOption(NonEmptyTrimmedString)(rawName), {
        onNone: () => Result.failVoid,
        onSome: (name) => Result.succeed({ name, language, gender: Option.none(), source }),
      }),
    ),
  )
}

const collectWikidataNameCandidates = (
  observation: ExternalDataObserved,
  payload: WikidataObservedData,
): ReadonlyArray<{
  readonly name: NonEmptyTrimmedString
  readonly language: string
  readonly gender: Option.Option<string>
  readonly source: ValueSource
}> => {
  const source = observationToValueSource(observation, payload.sourceUrl)

  return EffectArray.map(Record.toEntries(payload.labels), ([language, label]) => ({
    name: label,
    language,
    gender: Option.none(),
    source,
  }))
}

const collectGbifNameCandidates = (
  observation: ExternalDataObserved,
  payload: GbifObservedData,
): ReadonlyArray<{
  readonly name: NonEmptyTrimmedString
  readonly language: string
  readonly gender: Option.Option<string>
  readonly source: ValueSource
}> => {
  const source = observationToValueSource(observation, payload.sourceUrl)

  return EffectArray.map(payload.vernacularNames, (item) => ({
    name: item.vernacularName,
    language: EffectString.isEmpty(item.language.trim()) ? "und" : item.language,
    gender: Option.none(),
    source,
  }))
}

const makeNamePreferenceOrder = (
  preferredLanguage: SupportedLanguage,
): Order.Order<LocalizedNameProjection> =>
  Order.combineAll([
    Order.mapInput(Order.Number, (item: LocalizedNameProjection) =>
      item.language.toLowerCase().startsWith(preferredLanguage) ? 0 : 1,
    ),
    Order.mapInput(Order.Number, (item: LocalizedNameProjection) =>
      EffectArray.some(item.sources, ValueSource.guards.CLAIM) ? 0 : 1,
    ),
    Order.mapInput(Order.Number, (item: LocalizedNameProjection) => -item.sources.length),
  ])

type ProviderRollup = {
  readonly observation: ExternalDataObserved
  readonly names: ReadonlyArray<{
    readonly name: NonEmptyTrimmedString
    readonly language: string
    readonly gender: Option.Option<string>
    readonly source: ValueSource
  }>
  readonly scientificEntry: {
    readonly observation: ExternalDataObserved
    readonly sourceUrl: UrlAsString
    readonly values: ReadonlyArray<NonEmptyTrimmedString>
  }
  readonly links: ReadonlyArray<ExternalLinkProjection>
  readonly photos: ReadonlyArray<PhotoMediaProjection>
}

const commonsUrlForFilename = (filename: string): string =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(filename)}?width=960`

const rollupProviderObservation = (
  observation: ExternalDataObserved,
  data: ObservedProviderData,
): ProviderRollup =>
  ObservedProviderData.match(data, {
    WIKIDATA: ({ payload }) => {
      const source = observationToValueSource(observation, payload.sourceUrl)

      const wikipediaLinks = EffectArray.map(
        Record.toEntries(payload.wikipediaUrls),
        ([lang, url]) => ({
          label: `Wikipedia (${lang})`,
          url,
          provider: observation.provider,
        }),
      )

      return {
        observation,
        names: collectWikidataNameCandidates(observation, payload),
        scientificEntry: {
          observation,
          sourceUrl: payload.sourceUrl,
          values: payload.taxonNames,
        },
        links: [
          {
            label: `Wikidata (${payload.wikidataId})`,
            url: payload.sourceUrl,
            provider: observation.provider,
          },
          ...wikipediaLinks,
        ],
        photos: EffectArray.map(payload.imageFilenames, (filename) => ({
          url: commonsUrlForFilename(filename),
          caption: Option.none(),
          credit: Option.none(),
          sources: [source],
        })),
      }
    },
    GBIF: ({ payload }) => {
      const source = observationToValueSource(observation, payload.sourceUrl)

      return {
        observation,
        names: collectGbifNameCandidates(observation, payload),
        scientificEntry: {
          observation,
          sourceUrl: payload.sourceUrl,
          values: [payload.scientificName],
        },
        links: [
          {
            label: `GBIF (${payload.taxonId})`,
            url: payload.sourceUrl,
            provider: observation.provider,
          },
        ],
        photos: EffectArray.map(payload.media, (item) => ({
          url: item.identifier,
          caption: Option.none(),
          credit: item.creator,
          sources: [source],
        })),
      }
    },
    SYNTROPEDIA: ({ payload }) => ({
      observation,
      names: collectSyntropediaNameCandidates(observation, payload),
      scientificEntry: {
        observation,
        sourceUrl: payload.sourceUrl,
        values: [payload.scientificName, ...payload.scientificNameSynonyms],
      },
      links: [
        {
          label: `Syntropedia (#${payload.syntropediaPlantId})`,
          url: payload.sourceUrl,
          provider: observation.provider,
        },
      ],
      photos: [],
    }),
  })

const collectRollups = (
  observations: ReadonlyArray<ExternalDataObserved>,
): ReadonlyArray<ProviderRollup> =>
  EffectArray.filterMap(observations, (observation) =>
    Option.match(observationSuccessData(observation), {
      onNone: () => Result.failVoid,
      onSome: (data) => Result.succeed(rollupProviderObservation(observation, data)),
    }),
  )

/**
 * Extract merged vernacular names across `NAME` claims and external observations, ordered by language match then contributor count.
 */
export const extractLocalizedNames = (input: {
  readonly claims: ReadonlyArray<ClaimAdded>
  readonly observations: ReadonlyArray<ExternalDataObserved>
  readonly preferredLanguage?: SupportedLanguage
}): ReadonlyArray<LocalizedNameProjection> => {
  const claimCandidates = EffectArray.filterMap(input.claims, (claim) =>
    ClaimData.guards.NAME(claim.data)
      ? Result.succeed({
          name: claim.data.value,
          language: claim.data.language,
          gender: claim.data.gender,
          source: claimToValueSource(claim),
        })
      : Result.failVoid,
  )

  const externalCandidates = EffectArray.flatMap(
    collectRollups(input.observations),
    (rollup) => rollup.names,
  )

  const merged = EffectArray.reduce(
    [...claimCandidates, ...externalCandidates],
    HashMap.empty<string, LocalizedNameProjection>(),
    appendLocalizedName,
  )

  const entries = EffectArray.fromIterable(HashMap.values(merged))

  if (input.preferredLanguage === undefined) {
    return entries
  }

  return EffectArray.sort(entries, makeNamePreferenceOrder(input.preferredLanguage))
}

export const extractScientificNames = (
  claims: ReadonlyArray<ClaimAdded>,
  observations: ReadonlyArray<ExternalDataObserved>,
): ReadonlyArray<SourcedValue<NonEmptyTrimmedString>> => {
  const claimEntries = EffectArray.filterMap(claims, (claim) =>
    ClaimData.guards.SCIENTIFIC_NAME(claim.data)
      ? Result.succeed({ claim, value: claim.data.value })
      : Result.failVoid,
  )

  const externalEntries = EffectArray.map(
    collectRollups(observations),
    (rollup) => rollup.scientificEntry,
  )

  return mergeSourcedValues({
    claimEntries,
    externalEntries,
    keyOf: (value) => value.toLowerCase(),
  })
}

export const extractOriginDescriptions = (input: {
  readonly claims: ReadonlyArray<ClaimAdded>
  readonly observations: ReadonlyArray<ExternalDataObserved>
  readonly language: SupportedLanguage
}): ReadonlyArray<SourcedValue<NonEmptyTrimmedString>> => {
  const claimEntries = EffectArray.filterMap(input.claims, (claim) =>
    ClaimData.guards.ORIGIN_TEXT(claim.data) && claim.data.language === input.language
      ? Result.succeed({ claim, value: claim.data.value })
      : Result.failVoid,
  )

  const externalEntries = EffectArray.filterMap(input.observations, (observation) =>
    Option.match(observationSuccessData(observation), {
      onNone: () => Result.failVoid,
      onSome: (data) => {
        if (!ObservedProviderData.guards.WIKIDATA(data)) {
          return Result.failVoid
        }

        const wikidataPayload = data.payload
        const description = Option.fromNullishOr(wikidataPayload.descriptions[input.language])

        return Option.match(description, {
          onNone: () => Result.failVoid,
          onSome: (value) =>
            Result.succeed({
              observation,
              sourceUrl: wikidataPayload.sourceUrl,
              values: [value],
            }),
        })
      },
    }),
  )

  return mergeSourcedValues({
    claimEntries,
    externalEntries,
    keyOf: (value) => value.toLowerCase(),
  })
}

const emptyTaxonomy: TaxonomyProjection = {
  family: Option.none(),
  classification: [],
  sources: [],
}

export const extractTaxonomy = (
  observations: ReadonlyArray<ExternalDataObserved>,
): TaxonomyProjection =>
  EffectArray.reduce(observations, emptyTaxonomy, (state, observation) =>
    Option.match(observationSuccessData(observation), {
      onNone: () => state,
      onSome: (data) => {
        if (ObservedProviderData.guards.GBIF(data)) {
          const payload = data.payload

          return {
            ...state,
            classification: payload.classification,
            sources: [...state.sources, observationToValueSource(observation, payload.sourceUrl)],
          }
        }

        if (ObservedProviderData.guards.SYNTROPEDIA(data) && Option.isSome(data.payload.family)) {
          const payload = data.payload

          return {
            ...state,
            family: payload.family,
            sources: [...state.sources, observationToValueSource(observation, payload.sourceUrl)],
          }
        }

        return state
      },
    }),
  )

const upsertPruningResponse = (
  byKey: HashMap.HashMap<string, PruningResponseProjection>,
  entry: {
    readonly response: PruningResponse
    readonly seasonNote: Option.Option<NonEmptyTrimmedString>
    readonly source: ValueSource
  },
): HashMap.HashMap<string, PruningResponseProjection> => {
  const key = `${entry.response}::${Option.getOrElse(entry.seasonNote, () => "")}`

  return Option.match(HashMap.get(byKey, key), {
    onNone: () =>
      HashMap.set(byKey, key, {
        response: entry.response,
        seasonNote: entry.seasonNote,
        sources: [entry.source],
      }),
    onSome: (existing) =>
      HashMap.set(byKey, key, {
        response: existing.response,
        seasonNote: existing.seasonNote,
        sources: [...existing.sources, entry.source],
      }),
  })
}

export const extractPruningResponses = (
  claims: ReadonlyArray<ClaimAdded>,
  observations: ReadonlyArray<ExternalDataObserved>,
): ReadonlyArray<PruningResponseProjection> => {
  const afterClaims = EffectArray.reduce(
    claims,
    HashMap.empty<string, PruningResponseProjection>(),
    (map, claim) =>
      ClaimData.guards.PRUNING_RESPONSE(claim.data)
        ? upsertPruningResponse(map, {
            response: claim.data.value,
            seasonNote: claim.data.seasonNote,
            source: claimToValueSource(claim),
          })
        : map,
  )

  const afterExternal = EffectArray.reduce(observations, afterClaims, (map, observation) =>
    Option.match(observationSuccessData(observation), {
      onNone: () => map,
      onSome: (data) => {
        if (!ObservedProviderData.guards.SYNTROPEDIA(data)) {
          return map
        }

        const payload = data.payload

        return Option.match(payload.pruningResponse, {
          onNone: () => map,
          onSome: (response) =>
            upsertPruningResponse(map, {
              response,
              seasonNote: Option.none(),
              source: observationToValueSource(observation, payload.sourceUrl),
            }),
        })
      },
    }),
  )

  return EffectArray.fromIterable(HashMap.values(afterExternal))
}

type PhotoClaimEntry = {
  readonly claim: ClaimAdded
  readonly mediaAssetId: string
  readonly orderIndex: number
}

export const extractPhotos = (
  claims: ReadonlyArray<ClaimAdded>,
  observations: ReadonlyArray<ExternalDataObserved>,
): ReadonlyArray<PhotoMediaProjection> => {
  const photoClaims = EffectArray.sort(
    EffectArray.filterMap(claims, (claim) =>
      ClaimData.guards.PHOTO(claim.data)
        ? Result.succeed({
            claim,
            mediaAssetId: claim.data.mediaAssetId,
            orderIndex: claim.data.orderIndex,
          })
        : Result.failVoid,
    ),
    Order.mapInput(Order.Number, (entry: PhotoClaimEntry) => entry.orderIndex),
  )

  const communityPhotos: ReadonlyArray<PhotoMediaProjection> = EffectArray.map(
    photoClaims,
    (item) => ({
      url: `/media/${item.mediaAssetId}`,
      caption: item.claim.note,
      credit: Option.none(),
      sources: [claimToValueSource(item.claim)],
    }),
  )

  const externalPhotos = EffectArray.flatMap(
    collectRollups(observations),
    (rollup) => rollup.photos,
  )

  const merged = EffectArray.reduce(
    [...communityPhotos, ...externalPhotos],
    HashMap.empty<string, PhotoMediaProjection>(),
    (map, photo) =>
      Option.match(HashMap.get(map, photo.url), {
        onNone: () => HashMap.set(map, photo.url, photo),
        onSome: (existing) =>
          HashMap.set(map, photo.url, {
            ...existing,
            sources: [...existing.sources, ...photo.sources],
          }),
      }),
  )

  return EffectArray.fromIterable(HashMap.values(merged))
}

export const extractExternalLinks = (
  observations: ReadonlyArray<ExternalDataObserved>,
): ReadonlyArray<ExternalLinkProjection> =>
  EffectArray.flatMap(collectRollups(observations), (rollup) => rollup.links)

const selectSyntropediaRange = (
  payload: SyntropediaObservedData,
  claimTag: "HEIGHT_CM" | "CROWN_DIAMETER_CM" | "TEMPERATURE_C",
) => {
  if (claimTag === "HEIGHT_CM") {
    return payload.heightCmRange
  }

  if (claimTag === "CROWN_DIAMETER_CM") {
    return payload.crownDiameterCmRange
  }

  return Option.none()
}

export const extractRangeProperty = (input: {
  readonly claims: ReadonlyArray<ClaimAdded>
  readonly observations: ReadonlyArray<ExternalDataObserved>
  readonly claimTag: "HEIGHT_CM" | "CROWN_DIAMETER_CM" | "TEMPERATURE_C"
}): ReadonlyArray<SourcedValue<FiniteNumberRange>> => {
  const isTargetRangeClaim = ClaimData.isAnyOf(["HEIGHT_CM", "CROWN_DIAMETER_CM", "TEMPERATURE_C"])

  const claimEntries = EffectArray.filterMap(input.claims, (claim) =>
    isTargetRangeClaim(claim.data) && claim.claimType === input.claimTag
      ? Result.succeed({ claim, value: claim.data.range })
      : Result.failVoid,
  )

  const externalEntries = EffectArray.filterMap(input.observations, (observation) =>
    Option.match(observationSuccessData(observation), {
      onNone: () => Result.failVoid,
      onSome: (data) => {
        if (!ObservedProviderData.guards.SYNTROPEDIA(data)) {
          return Result.failVoid
        }

        const payload = data.payload

        return Option.match(selectSyntropediaRange(payload, input.claimTag), {
          onNone: () => Result.failVoid,
          onSome: (range) =>
            Result.succeed({
              observation,
              sourceUrl: payload.sourceUrl,
              values: [
                FiniteNumberRange.make({
                  minimum: Option.some(range.minimum),
                  maximum: Option.some(range.maximum),
                }),
              ],
            }),
        })
      },
    }),
  )

  return mergeSourcedValues({
    claimEntries,
    externalEntries,
    keyOf: (range) =>
      `${Option.getOrElse(range.minimum, () => "")}..${Option.getOrElse(range.maximum, () => "")}`,
  })
}

export const extractDaysToHarvest = (
  claims: ReadonlyArray<ClaimAdded>,
  observations: ReadonlyArray<ExternalDataObserved>,
): ReadonlyArray<SourcedValue<NonNegativeIntRange>> => {
  const claimEntries = EffectArray.filterMap(claims, (claim) =>
    ClaimData.guards.DAYS_TO_HARVEST(claim.data)
      ? Result.succeed({ claim, value: claim.data.range })
      : Result.failVoid,
  )

  const externalEntries = EffectArray.filterMap(observations, (observation) =>
    Option.match(observationSuccessData(observation), {
      onNone: () => Result.failVoid,
      onSome: (data) => {
        if (!ObservedProviderData.guards.SYNTROPEDIA(data)) {
          return Result.failVoid
        }

        const payload = data.payload

        const parsed = Option.flatMap(payload.daysToHarvest, (range) =>
          Schema.decodeOption(NonNegativeIntRange)({
            minimum: range.minimum,
            maximum: range.maximum,
          }),
        )

        return Option.match(parsed, {
          onNone: () => Result.failVoid,
          onSome: (validated) =>
            Result.succeed({
              observation,
              sourceUrl: payload.sourceUrl,
              values: [validated],
            }),
        })
      },
    }),
  )

  return mergeSourcedValues({
    claimEntries,
    externalEntries,
    keyOf: (range) =>
      `${Option.getOrElse(range.minimum, () => "")}..${Option.getOrElse(range.maximum, () => "")}`,
  })
}

export const extractCompanionPlantIds = (
  claims: ReadonlyArray<ClaimAdded>,
): ReadonlyArray<SourcedValue<WikiArticleId>> => {
  const claimEntries = EffectArray.filterMap(claims, (claim) =>
    ClaimData.guards.COMPANION_PLANT(claim.data)
      ? Result.succeed({ claim, value: claim.data.companionArticleId })
      : Result.failVoid,
  )

  return mergeSourcedValues({ claimEntries, externalEntries: [], keyOf: (id) => id })
}

export const extractCultivarParentIds = (
  claims: ReadonlyArray<ClaimAdded>,
): ReadonlyArray<SourcedValue<WikiArticleId>> => {
  const claimEntries = EffectArray.filterMap(claims, (claim) =>
    ClaimData.guards.CULTIVAR_OF(claim.data)
      ? Result.succeed({ claim, value: claim.data.parentArticleId })
      : Result.failVoid,
  )

  return mergeSourcedValues({ claimEntries, externalEntries: [], keyOf: (id) => id })
}

export const latestActivityTimestamp = (
  claims: ReadonlyArray<ClaimAdded>,
  observations: ReadonlyArray<ExternalDataObserved>,
): Option.Option<UtcTimestamp> => {
  const claimTimes = EffectArray.map(claims, (claim) => claim.claimedAt)
  const observationTimes = EffectArray.map(observations, (observation) => observation.observedAt)
  const allTimes = [...claimTimes, ...observationTimes]

  return EffectArray.match(allTimes, {
    onEmpty: () => Option.none(),
    onNonEmpty: (nonEmptyTimes) =>
      Option.some(
        EffectArray.reduce(nonEmptyTimes, nonEmptyTimes[0], (latest, current) =>
          DateTime.toEpochMillis(current) > DateTime.toEpochMillis(latest) ? current : latest,
        ),
      ),
  })
}
