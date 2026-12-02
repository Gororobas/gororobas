import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { Activity, Workflow } from "effect/workflow"

import {
  PermanentWorkflowError,
  RamaRuntime,
  TransientWorkflowError,
  defineWorkflowTask,
} from "../rama/index.js"
import { WikiDepots } from "./depots.js"
import { WikiPStates } from "./pstates.js"
import {
  ArticleId,
  DEFAULT_GBIF_CHECKLIST_KEY,
  GbifChecklistKey,
  GbifSelectionProvenance,
  GbifTaxonId,
  ObservationId,
  SupportedLanguage,
  UtcTimestamp,
  WikidataId,
  WikidataSelectionProvenance,
} from "./schemas.js"

// ─── External Provider Service (Idiomatic Effect v4 Context.Service) ──────────

export interface ExternalDataProvidersService {
  readonly fetchWikidataEntity: (input: {
    readonly wikidataId: WikidataId
    readonly articleId: ArticleId
  }) => Effect.Effect<
    {
      readonly lastrevid: number
      readonly labels: Readonly<Partial<Record<SupportedLanguage, string>>>
      readonly gbifTaxonIds: readonly GbifTaxonId[]
    },
    | { readonly kind: "TRANSIENT"; readonly message: string }
    | { readonly kind: "NOT_FOUND" }
    | { readonly kind: "REDIRECTED"; readonly redirectedToWikidataId: WikidataId }
  >

  readonly fetchGbifTaxonMetadata: (input: {
    readonly taxonId: GbifTaxonId
    readonly checklistKey: GbifChecklistKey
    readonly articleId: ArticleId
  }) => Effect.Effect<
    {
      readonly scientificName: string
      readonly taxonRank: string
      readonly classification: readonly {
        readonly taxonId: GbifTaxonId
        readonly scientificName: string
        readonly taxonRank: string
      }[]
      readonly vernacularNames: readonly {
        readonly vernacularName: string
        readonly language: string
      }[]
    },
    | { readonly kind: "TRANSIENT"; readonly message: string }
    | { readonly kind: "NOT_FOUND" }
  >
}

export class ExternalDataProviders extends Context.Service<
  ExternalDataProviders,
  ExternalDataProvidersService
>()("@gororobas/single-node-rama/ExternalDataProviders") {}

export const DefaultNoopExternalProvidersLayer: Layer.Layer<ExternalDataProviders> = Layer.succeed(
  ExternalDataProviders,
  {
    fetchWikidataEntity: () => Effect.fail({ kind: "NOT_FOUND" }),
    fetchGbifTaxonMetadata: () => Effect.fail({ kind: "NOT_FOUND" }),
  },
)

// ─── Effect Workflows (effect/workflow) ───────────────────────────────────────

const FetchWikidataPayload = Schema.Struct({
  idempotencyKey: Schema.NonEmptyString,
  articleId: ArticleId,
  wikidataId: WikidataId,
  provenance: WikidataSelectionProvenance,
  /** Deterministic timestamp stamped by the originating microbatch or caller — retry-safe! */
  requestedAt: UtcTimestamp,
  checklistKey: GbifChecklistKey,
})

const FetchGbifPayload = Schema.Struct({
  idempotencyKey: Schema.NonEmptyString,
  articleId: ArticleId,
  taxonId: GbifTaxonId,
  checklistKey: GbifChecklistKey,
  provenance: GbifSelectionProvenance,
  requestedAt: UtcTimestamp,
})

const FetchWorkflowError = Schema.Union([TransientWorkflowError, PermanentWorkflowError])

const WikidataActivityResult = Schema.TaggedUnion({
  OK: {
    lastrevid: Schema.Int,
    labels: Schema.Record(Schema.NonEmptyString, Schema.NonEmptyString),
    gbifTaxonIds: Schema.Array(GbifTaxonId),
  },
  NOT_FOUND: {},
  REDIRECTED: { redirectedToWikidataId: WikidataId },
})

const GbifActivityResult = Schema.TaggedUnion({
  OK: {
    scientificName: Schema.NonEmptyString,
    taxonRank: Schema.NonEmptyString,
    classification: Schema.Array(
      Schema.Struct({
        taxonId: GbifTaxonId,
        scientificName: Schema.NonEmptyString,
        taxonRank: Schema.NonEmptyString,
      }),
    ),
    vernacularNames: Schema.Array(
      Schema.Struct({
        vernacularName: Schema.NonEmptyString,
        language: Schema.NonEmptyString,
      }),
    ),
  },
  NOT_FOUND: {},
})

export const FetchWikidataWorkflow = Workflow.make("FetchWikidataEntity/v1", {
  payload: FetchWikidataPayload.fields,
  success: Schema.Void,
  error: FetchWorkflowError,
  idempotencyKey: (payload) => payload.idempotencyKey,
})

export const FetchGbifWorkflow = Workflow.make("FetchGbifTaxonData/v1", {
  payload: FetchGbifPayload.fields,
  success: Schema.Void,
  error: FetchWorkflowError,
  idempotencyKey: (payload) => payload.idempotencyKey,
})

/**
 * Registers both Effect Workflows against `WorkflowEngine`, injecting `ExternalDataProviders`
 * and `RamaRuntime` via Effect Layers (no closures!).
 */
export const WikiWorkflowsLive = Layer.mergeAll(
  FetchWikidataWorkflow.toLayer((payload) =>
    Effect.gen(function* () {
      const providers = yield* ExternalDataProviders
      const runtime = yield* RamaRuntime

      const fetched = yield* Activity.make({
        name: "fetch-wikidata-entity",
        success: WikidataActivityResult,
        error: FetchWorkflowError,
        execute: providers
          .fetchWikidataEntity({
            wikidataId: payload.wikidataId,
            articleId: payload.articleId,
          })
          .pipe(
            Effect.map((data): typeof WikidataActivityResult.Type => {
              const filteredLabels: Record<string, string> = {}
              for (const lang of ["pt", "en", "es"] as const) {
                const val = data.labels[lang]
                if (val !== undefined && val.trim() !== "") filteredLabels[lang] = val
              }
              return {
                _tag: "OK",
                lastrevid: data.lastrevid,
                labels: filteredLabels,
                gbifTaxonIds: [...data.gbifTaxonIds],
              }
            }),
            Effect.catch((err) => {
              if (err.kind === "TRANSIENT") {
                return Effect.fail(
                  new TransientWorkflowError({
                    workflowName: "FetchWikidataEntity",
                    message: err.message,
                  }),
                )
              }
              if (err.kind === "NOT_FOUND") {
                return Effect.succeed<typeof WikidataActivityResult.Type>({ _tag: "NOT_FOUND" })
              }
              return Effect.succeed<typeof WikidataActivityResult.Type>({
                _tag: "REDIRECTED",
                redirectedToWikidataId: err.redirectedToWikidataId,
              })
            }),
          ),
      })

      if (fetched._tag !== "OK") {
        yield* Activity.make({
          name: "append-wikidata-failure",
          error: FetchWorkflowError,
          execute: runtime
            .append(
              WikiDepots.ExternalFetchFailed,
              {
                target: { _tag: "WIKIDATA", wikidataId: payload.wikidataId },
                articleId: payload.articleId,
                failedAt: payload.requestedAt,
                error:
                  fetched._tag === "NOT_FOUND"
                    ? { _tag: "NOT_FOUND" }
                    : {
                        _tag: "REDIRECTED",
                        redirectedToWikidataId: fetched.redirectedToWikidataId,
                      },
              },
              {
                commandId: `fail:${payload.idempotencyKey}`,
                ackLevel: "appendAck",
                timestamp: payload.requestedAt,
              },
            )
            .pipe(
              Effect.asVoid,
              Effect.mapError(
                (err) =>
                  new TransientWorkflowError({
                    workflowName: "FetchWikidataEntity",
                    message: String(err),
                  }),
              ),
            ),
        })
        return
      }

      yield* Activity.make({
        name: "append-wikidata-record",
        error: FetchWorkflowError,
        execute: runtime
          .append(
            WikiDepots.WikidataRecordReceived,
            {
              observationId: `wd-obs:${payload.idempotencyKey}` as ObservationId,
              wikidataSelection: {
                wikidataId: payload.wikidataId,
                articleId: payload.articleId,
                provenance: payload.provenance,
              },
              fetchedAt: payload.requestedAt,
              lastrevid: fetched.lastrevid,
              labels: fetched.labels,
              gbifTaxonIds: [...fetched.gbifTaxonIds],
              checklistKey: payload.checklistKey ?? DEFAULT_GBIF_CHECKLIST_KEY,
            },
            {
              commandId: `ok:${payload.idempotencyKey}`,
              ackLevel: "appendAck",
              timestamp: payload.requestedAt,
            },
          )
          .pipe(
            Effect.asVoid,
            Effect.mapError(
              (err) =>
                new TransientWorkflowError({
                  workflowName: "FetchWikidataEntity",
                  message: String(err),
                }),
            ),
          ),
      })
    }),
  ),
  FetchGbifWorkflow.toLayer((payload) =>
    Effect.gen(function* () {
      const providers = yield* ExternalDataProviders
      const runtime = yield* RamaRuntime

      const fetched = yield* Activity.make({
        name: "fetch-gbif-taxon",
        success: GbifActivityResult,
        error: FetchWorkflowError,
        execute: providers
          .fetchGbifTaxonMetadata({
            taxonId: payload.taxonId,
            checklistKey: payload.checklistKey,
            articleId: payload.articleId,
          })
          .pipe(
            Effect.map(
              (data): typeof GbifActivityResult.Type => ({
                _tag: "OK",
                scientificName: data.scientificName,
                taxonRank: data.taxonRank,
                classification: [...data.classification],
                vernacularNames: [...data.vernacularNames],
              }),
            ),
            Effect.catch((err) => {
              if (err.kind === "TRANSIENT") {
                return Effect.fail(
                  new TransientWorkflowError({
                    workflowName: "FetchGbifTaxonData",
                    message: err.message,
                  }),
                )
              }
              return Effect.succeed<typeof GbifActivityResult.Type>({ _tag: "NOT_FOUND" })
            }),
          ),
      })

      if (fetched._tag !== "OK") {
        yield* Activity.make({
          name: "append-gbif-failure",
          error: FetchWorkflowError,
          execute: runtime
            .append(
              WikiDepots.ExternalFetchFailed,
              {
                target: {
                  _tag: "GBIF",
                  taxonId: payload.taxonId,
                  checklistKey: payload.checklistKey,
                },
                articleId: payload.articleId,
                failedAt: payload.requestedAt,
                error: { _tag: "NOT_FOUND" },
              },
              {
                commandId: `fail:${payload.idempotencyKey}`,
                ackLevel: "appendAck",
                timestamp: payload.requestedAt,
              },
            )
            .pipe(
              Effect.asVoid,
              Effect.mapError(
                (err) =>
                  new TransientWorkflowError({
                    workflowName: "FetchGbifTaxonData",
                    message: String(err),
                  }),
              ),
            ),
        })
        return
      }

      yield* Activity.make({
        name: "append-gbif-record",
        error: FetchWorkflowError,
        execute: runtime
          .append(
            WikiDepots.GbifTaxonMetadataReceived,
            {
              observationId: `gbif-obs:${payload.idempotencyKey}` as ObservationId,
              taxonSelection: {
                taxonId: payload.taxonId,
                articleId: payload.articleId,
                provenance: payload.provenance,
                checklistKey: payload.checklistKey,
              },
              fetchedAt: payload.requestedAt,
              scientificName: fetched.scientificName,
              taxonRank: fetched.taxonRank,
              classification: [...fetched.classification],
              vernacularNames: [...fetched.vernacularNames],
            },
            {
              commandId: `ok:${payload.idempotencyKey}`,
              ackLevel: "appendAck",
              timestamp: payload.requestedAt,
            },
          )
          .pipe(
            Effect.asVoid,
            Effect.mapError(
              (err) =>
                new TransientWorkflowError({
                  workflowName: "FetchGbifTaxonData",
                  message: String(err),
                }),
            ),
          ),
      })
    }),
  ),
)

export const WikiWorkflowTasks = {
  FetchWikidataEntity: defineWorkflowTask({
    name: "FetchWikidataEntity",
    workflow: FetchWikidataWorkflow,
    readPStates: [WikiPStates.ArticlesByWikidataId],
    emitDepots: [WikiDepots.WikidataRecordReceived, WikiDepots.ExternalFetchFailed],
    description: "Effect Workflow fetching Wikidata labels & P846 GBIF IDs on selection changes.",
  }),
  FetchGbifTaxonData: defineWorkflowTask({
    name: "FetchGbifTaxonData",
    workflow: FetchGbifWorkflow,
    readPStates: [WikiPStates.ArticlesByGbifTaxonId],
    emitDepots: [WikiDepots.GbifTaxonMetadataReceived, WikiDepots.ExternalFetchFailed],
    description: "Effect Workflow fetching GBIF taxonomy & vernacular names on selection changes.",
  }),
} as const

export const workflowEpochUtc = (ms: number): DateTime.Utc => DateTime.makeUnsafe(ms)
