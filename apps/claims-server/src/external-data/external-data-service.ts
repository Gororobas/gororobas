import {
  ClaimsArticleNotFoundError,
  ClaimsExternalFetchError,
  ExternalDataObserved,
  ExternalIdsProjection,
  ExternalObservationId,
  ExternalObservationOutcome,
  ExternalProvider,
  GbifMediaItem,
  GbifObservedData,
  GbifTaxonClassificationNode,
  GbifTaxonId,
  GbifVernacularName,
  NonEmptyTrimmedString,
  ObservedProviderData,
  UrlAsString,
  WikiArticleId,
  WikidataId,
  WikidataObservedData,
  formatEntityObservedId,
  insertExternalObservation,
  queryLatestArticleObservations,
} from "@gororobas/claims-domain"
import { IdGen } from "@gororobas/domain"
import {
  Array as EffectArray,
  Clock,
  Config,
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Predicate,
  Record,
  Result,
  Schema,
} from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { JazzBackend } from "jazz-tools/effect/backend"

import { ExternalIdsService } from "../lenses/external-ids-service.js"
import { SyntropediaCatalogService } from "./syntropedia-catalog-service.js"

// oxlint-disable-next-line custom-lint-rules/no-direct-id-construction -- Published GBIF Catalogue of Life checklist identifier.
const calendarOfLifeChecklistKey = "7ddf754f-d193-4cc9-b351-99906754a03b"

const WikidataStatement = Schema.Struct({
  rank: Schema.optional(Schema.String),
  mainsnak: Schema.Struct({
    snaktype: Schema.String,
    datavalue: Schema.optional(
      Schema.Struct({
        type: Schema.String,
        value: Schema.Json,
      }),
    ),
  }),
})

const WikidataEntity = Schema.Struct({
  id: Schema.String,
  lastrevid: Schema.optional(Schema.Int),
  labels: Schema.optional(
    Schema.Record(Schema.String, Schema.Struct({ language: Schema.String, value: Schema.String })),
  ),
  descriptions: Schema.optional(
    Schema.Record(Schema.String, Schema.Struct({ language: Schema.String, value: Schema.String })),
  ),
  claims: Schema.optional(Schema.Record(Schema.String, Schema.Array(WikidataStatement))),
  sitelinks: Schema.optional(
    Schema.Record(Schema.String, Schema.Struct({ site: Schema.String, url: Schema.String })),
  ),
})

const WikidataEntityDataResponse = Schema.Struct({
  entities: Schema.Record(Schema.String, WikidataEntity),
})

const GbifSpeciesMatchResponse = Schema.Struct({
  usage: Schema.optional(Schema.Struct({ key: Schema.String })),
  acceptedUsage: Schema.optional(Schema.Struct({ key: Schema.String })),
})

const GbifTaxonMetadataResponse = Schema.Struct({
  scientificName: Schema.String,
  taxonRank: Schema.String,
  classification: Schema.Array(
    Schema.Struct({
      scientificName: Schema.String,
      taxonRank: Schema.String,
      taxonID: Schema.String,
    }),
  ),
  vernacularNames: Schema.optional(
    Schema.Array(
      Schema.Struct({
        vernacularName: Schema.String,
        language: Schema.optional(Schema.String),
      }),
    ),
  ),
})

const GbifOccurrencesResponse = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      key: Schema.Int,
      media: Schema.optional(
        Schema.Array(
          Schema.Struct({
            type: Schema.optional(Schema.String),
            identifier: Schema.optional(Schema.String),
            creator: Schema.optional(Schema.String),
            license: Schema.optional(Schema.String),
            references: Schema.optional(Schema.String),
          }),
        ),
      ),
    }),
  ),
})

const extractStringClaims = (
  claims: Readonly<Record<string, ReadonlyArray<typeof WikidataStatement.Type>>>,
  property: string,
): ReadonlyArray<string> =>
  EffectArray.filterMap(claims[property] ?? [], (statement) => {
    if (statement.rank === "deprecated" || statement.mainsnak.snaktype !== "value") {
      return Result.failVoid
    }

    const raw = statement.mainsnak.datavalue?.value

    return Predicate.isString(raw) ? Result.succeed(raw) : Result.failVoid
  })

const toLocalizedTextRecord = (
  source: Readonly<Record<string, { readonly value: string }>>,
): Readonly<Record<string, NonEmptyTrimmedString>> =>
  Record.fromEntries(
    EffectArray.filterMap(Record.toEntries(source), ([lang, entry]) =>
      Option.match(Schema.decodeOption(NonEmptyTrimmedString)(entry.value), {
        onNone: () => Result.failVoid,
        onSome: (val) => Result.succeed([lang, val] as const),
      }),
    ),
  )

const parseWikidataEntityPayload = (
  wikidataId: WikidataId,
  entity: typeof WikidataEntity.Type,
): WikidataObservedData => {
  const claims = entity.claims ?? {}

  const taxonNames = EffectArray.filterMap(extractStringClaims(claims, "P225"), (raw) =>
    Result.fromOption(Schema.decodeOption(NonEmptyTrimmedString)(raw), () => undefined),
  )

  const gbifTaxonIds = EffectArray.filterMap(
    [...extractStringClaims(claims, "P14607"), ...extractStringClaims(claims, "P846")],
    (raw) => Result.fromOption(Schema.decodeOption(GbifTaxonId)(raw), () => undefined),
  )

  const wikipediaUrls = Record.fromEntries(
    EffectArray.filterMap(["pt", "en", "es"], (lang) => {
      const site = entity.sitelinks?.[`${lang}wiki`]

      if (site === undefined) {
        return Result.failVoid
      }

      return Option.match(Schema.decodeOption(UrlAsString)(site.url), {
        onNone: () => Result.failVoid,
        onSome: (url) => Result.succeed([lang, url] as const),
      })
    }),
  )

  const imageFilenames = EffectArray.filterMap(extractStringClaims(claims, "P18"), (raw) =>
    Result.fromOption(Schema.decodeOption(NonEmptyTrimmedString)(raw), () => undefined),
  )

  const sourceUrl = Schema.decodeSync(UrlAsString)(
    `https://www.wikidata.org/wiki/${encodeURIComponent(wikidataId)}`,
  )

  return WikidataObservedData.make({
    wikidataId,
    revisionId: entity.lastrevid ?? 0,
    sourceUrl,
    labels: toLocalizedTextRecord(entity.labels ?? {}),
    descriptions: toLocalizedTextRecord(entity.descriptions ?? {}),
    taxonNames,
    gbifTaxonIds,
    wikipediaUrls,
    imageFilenames,
  })
}

const parseGbifClassification = (
  nodes: ReadonlyArray<{
    readonly scientificName: string
    readonly taxonRank: string
    readonly taxonID: string
  }>,
): ReadonlyArray<GbifTaxonClassificationNode> =>
  EffectArray.filterMap(nodes, (node) => {
    const idOpt = Schema.decodeOption(GbifTaxonId)(node.taxonID)
    const nameOpt = Schema.decodeOption(NonEmptyTrimmedString)(node.scientificName)
    const rankOpt = Schema.decodeOption(NonEmptyTrimmedString)(node.taxonRank)

    if (Option.isNone(idOpt) || Option.isNone(nameOpt) || Option.isNone(rankOpt)) {
      return Result.failVoid
    }

    return Result.succeed(
      GbifTaxonClassificationNode.make({
        taxonId: idOpt.value,
        scientificName: nameOpt.value,
        taxonRank: rankOpt.value,
      }),
    )
  })

const parseGbifMedia = (
  results: typeof GbifOccurrencesResponse.Type.results,
): ReadonlyArray<GbifMediaItem> =>
  EffectArray.flatMap(results, (occ) =>
    EffectArray.filterMap(occ.media ?? [], (item) => {
      if (item.type !== "StillImage" || item.identifier === undefined) {
        return Result.failVoid
      }

      const idUrl = Schema.decodeOption(UrlAsString)(item.identifier)

      if (Option.isNone(idUrl)) {
        return Result.failVoid
      }

      return Result.succeed(
        GbifMediaItem.make({
          identifier: idUrl.value,
          creator: Option.flatMap(Option.fromNullishOr(item.creator), (v) =>
            Schema.decodeOption(NonEmptyTrimmedString)(v),
          ),
          license: Option.flatMap(Option.fromNullishOr(item.license), (v) =>
            Schema.decodeOption(NonEmptyTrimmedString)(v),
          ),
          references: Option.flatMap(Option.fromNullishOr(item.references), (v) =>
            Schema.decodeOption(UrlAsString)(v),
          ),
        }),
      )
    }),
  )

export class ExternalDataService extends Context.Service<
  ExternalDataService,
  {
    readonly getArticleExternalData: (articleId: WikiArticleId) => Effect.Effect<
      {
        readonly articleId: WikiArticleId
        readonly externalIds: ExternalIdsProjection
        readonly observations: ReadonlyArray<ExternalDataObserved>
      },
      ClaimsArticleNotFoundError
    >
    readonly fetchAndPersistArticle: (articleId: WikiArticleId) => Effect.Effect<
      {
        readonly articleId: WikiArticleId
        readonly externalIds: ExternalIdsProjection
        readonly observations: ReadonlyArray<ExternalDataObserved>
      },
      ClaimsArticleNotFoundError | ClaimsExternalFetchError
    >
  }
>()("claims-server/ExternalDataService") {
  static readonly make = Effect.fn("ExternalDataService.make")(function* () {
    // Wikimedia answers requests without a descriptive User-Agent with 429.
    const userAgent = yield* Config.String("EXTERNAL_DATA_USER_AGENT").pipe(
      Config.withDefault("Gororobas/1.0 (https://gororobas.com)"),
    )

    const http = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest(HttpClientRequest.setHeader("User-Agent", userAgent)),
    )

    const jazzBackend = yield* JazzBackend
    const externalIdsService = yield* ExternalIdsService
    const syntropedia = yield* SyntropediaCatalogService
    const idGen = yield* IdGen

    const buildObservation = Effect.fn("ExternalDataService.buildObservation")(function* (params: {
      readonly articleId: WikiArticleId
      readonly provider: ExternalProvider
      readonly outcome: ExternalObservationOutcome
    }) {
      const nowMs = yield* Clock.currentTimeMillis

      const observationId = yield* Schema.decodeEffect(ExternalObservationId)(
        idGen.generate(),
      ).pipe(Effect.orDie)

      return ExternalDataObserved.make({
        observationId,
        articleId: params.articleId,
        provider: params.provider,
        entityObservedId: formatEntityObservedId({
          articleId: params.articleId,
          provider: params.provider,
        }),
        observedAt: DateTime.makeUnsafe(nowMs),
        outcome: params.outcome,
      })
    })

    const fetchWikidataPayload = Effect.fn("ExternalDataService.fetchWikidataPayload")(function* (
      wikidataId: WikidataId,
    ) {
      const response = yield* http.get(
        `https://www.wikidata.org/wiki/Special:EntityData/${encodeURIComponent(wikidataId)}.json`,
      )

      const parsed = yield* HttpClientResponse.schemaBodyJson(WikidataEntityDataResponse)(response)

      const entityOption = Option.fromNullishOr(parsed.entities[wikidataId])

      const entity = yield* Effect.fromOption(entityOption).pipe(
        Effect.mapError(() => "Entity missing from Wikidata response"),
      )

      return parseWikidataEntityPayload(wikidataId, entity)
    })

    const fetchWikidataObservation = Effect.fn("ExternalDataService.fetchWikidataObservation")(
      function* (articleId: WikiArticleId, wikidataId: WikidataId) {
        const fetchedOutcome = yield* Effect.result(fetchWikidataPayload(wikidataId))

        const outcome = Result.match(fetchedOutcome, {
          onSuccess: (payload) =>
            ExternalObservationOutcome.cases.SUCCESS.make({
              data: ObservedProviderData.cases.WIKIDATA.make({ payload }),
            }),
          onFailure: (failure) =>
            ExternalObservationOutcome.cases.FAILURE.make({
              message: Schema.decodeSync(NonEmptyTrimmedString)(
                `Wikidata fetch failed: ${String(failure).slice(0, 240)}`,
              ),
              retryable: true,
            }),
        })

        return yield* buildObservation({
          articleId,
          provider: "WIKIDATA",
          outcome,
        })
      },
    )

    const resolveGbifKey = Effect.fn("ExternalDataService.resolveGbifKey")(function* (
      candidateId: GbifTaxonId,
    ) {
      if (!/^\d+$/.test(candidateId)) {
        return candidateId
      }

      const response = yield* http.get(
        `https://api.gbif.org/v2/species/match?checklistKey=${calendarOfLifeChecklistKey}&taxonID=${encodeURIComponent(`gbif:${candidateId}`)}`,
      )

      const matched = yield* HttpClientResponse.schemaBodyJson(GbifSpeciesMatchResponse)(response)
      const resolved = matched.acceptedUsage?.key ?? matched.usage?.key

      return Option.getOrElse(
        Option.flatMap(Option.fromNullishOr(resolved), (raw) =>
          Schema.decodeOption(GbifTaxonId)(raw),
        ),
        () => candidateId,
      )
    })

    const fetchGbifPayload = Effect.fn("ExternalDataService.fetchGbifPayload")(function* (
      candidateId: GbifTaxonId,
    ) {
      const resolvedTaxonId = yield* resolveGbifKey(candidateId)

      const infoResponse = yield* http.get(
        `https://api.gbif.org/v2/experimental/taxon/${calendarOfLifeChecklistKey}/${encodeURIComponent(resolvedTaxonId)}/info`,
      )

      const info = yield* HttpClientResponse.schemaBodyJson(GbifTaxonMetadataResponse)(infoResponse)

      const occurrencesResponse = yield* http.get(
        `https://api.gbif.org/v1/occurrence/search?taxonKey=${encodeURIComponent(resolvedTaxonId)}&checklistKey=${calendarOfLifeChecklistKey}&limit=12&mediaType=StillImage`,
      )

      const occurrences =
        yield* HttpClientResponse.schemaBodyJson(GbifOccurrencesResponse)(occurrencesResponse)

      const vernacularNames = EffectArray.filterMap(info.vernacularNames ?? [], (item) =>
        Option.match(Schema.decodeOption(NonEmptyTrimmedString)(item.vernacularName), {
          onNone: () => Result.failVoid,
          onSome: (vernacularName) =>
            Result.succeed(
              GbifVernacularName.make({
                vernacularName,
                language: item.language ?? "",
              }),
            ),
        }),
      )

      return GbifObservedData.make({
        taxonId: resolvedTaxonId,
        checklistKey: yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          calendarOfLifeChecklistKey,
        ).pipe(Effect.orDie),
        sourceUrl: yield* Schema.decodeEffect(UrlAsString)(
          `https://www.checklistbank.org/dataset/COL/taxon/${encodeURIComponent(resolvedTaxonId)}`,
        ).pipe(Effect.orDie),
        scientificName: yield* Schema.decodeEffect(NonEmptyTrimmedString)(info.scientificName).pipe(
          Effect.orDie,
        ),
        taxonRank: yield* Schema.decodeEffect(NonEmptyTrimmedString)(info.taxonRank).pipe(
          Effect.orDie,
        ),
        classification: parseGbifClassification(info.classification),
        vernacularNames,
        media: parseGbifMedia(occurrences.results),
      })
    })

    const fetchGbifObservation = Effect.fn("ExternalDataService.fetchGbifObservation")(function* (
      articleId: WikiArticleId,
      candidateId: GbifTaxonId,
    ) {
      const fetchedOutcome = yield* Effect.result(fetchGbifPayload(candidateId))

      const outcome = Result.match(fetchedOutcome, {
        onSuccess: (payload) =>
          ExternalObservationOutcome.cases.SUCCESS.make({
            data: ObservedProviderData.cases.GBIF.make({ payload }),
          }),
        onFailure: (failure) =>
          ExternalObservationOutcome.cases.FAILURE.make({
            message: Schema.decodeSync(NonEmptyTrimmedString)(
              `GBIF fetch failed: ${String(failure).slice(0, 240)}`,
            ),
            retryable: true,
          }),
      })

      return yield* buildObservation({
        articleId,
        provider: "GBIF",
        outcome,
      })
    })

    const getArticleExternalData = Effect.fn("ExternalDataService.getArticleExternalData")(
      function* (articleId: WikiArticleId) {
        const externalIds = yield* externalIdsService.getForArticle(articleId)
        const authorityDb = yield* jazzBackend.authority

        const obsOutcome = yield* Effect.result(
          queryLatestArticleObservations(authorityDb, articleId),
        )

        const observations = Result.isSuccess(obsOutcome) ? obsOutcome.success : []

        return {
          articleId,
          externalIds,
          observations,
        }
      },
    )

    const fetchAndPersistArticle = Effect.fn("ExternalDataService.fetchAndPersistArticle")(
      function* (articleId: WikiArticleId) {
        const initialIds = yield* externalIdsService.getForArticle(articleId)
        const authorityDb = yield* jazzBackend.authority

        const persistObs = Effect.fn("ExternalDataService.persistObs")(function* (
          observation: ExternalDataObserved,
        ) {
          const outcome = yield* Effect.result(insertExternalObservation(authorityDb, observation))

          if (Result.isFailure(outcome)) {
            const message = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
              `Failed to persist external observation: ${String(outcome.failure)}`,
            ).pipe(Effect.orDie)

            return yield* new ClaimsExternalFetchError({ message })
          }

          return outcome.success
        })

        if (Option.isSome(initialIds.wikidataId)) {
          const wikidataObs = yield* fetchWikidataObservation(
            articleId,
            initialIds.wikidataId.value,
          )

          yield* persistObs(wikidataObs)
        }

        const refreshedIds = yield* externalIdsService.getForArticle(articleId)

        if (Option.isSome(refreshedIds.syntropediaPlantId)) {
          const plantOpt = yield* syntropedia.findById(refreshedIds.syntropediaPlantId.value)

          if (Option.isSome(plantOpt)) {
            const syntropediaObs = yield* buildObservation({
              articleId,
              provider: "SYNTROPEDIA",
              outcome: ExternalObservationOutcome.cases.SUCCESS.make({
                data: ObservedProviderData.cases.SYNTROPEDIA.make({
                  payload: plantOpt.value,
                }),
              }),
            })

            yield* persistObs(syntropediaObs)
          }
        }

        if (Option.isSome(refreshedIds.gbifTaxonId)) {
          const gbifObs = yield* fetchGbifObservation(articleId, refreshedIds.gbifTaxonId.value)

          yield* persistObs(gbifObs)
        }

        return yield* getArticleExternalData(articleId)
      },
    )

    return {
      getArticleExternalData,
      fetchAndPersistArticle,
    }
  })

  static readonly layer = Layer.effect(this, this.make())
}
