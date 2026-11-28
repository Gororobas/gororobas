import { Clock, Effect, Option, Schema } from "effect"

import {
  CommandRejectedError,
  type RamaRuntime,
  type TriggerExecutionError,
  defineDepot,
  defineGuardedCommand,
  definePState,
  defineRamaModule,
  defineReactiveTrigger,
  defineTransformation,
} from "../rama/index.js"
import { rankHeightsByReaderAffinity } from "./affinity.js"
import {
  ArticleDocumentValue,
  ArticleId,
  ArticleNameClaimEvent,
  ArticleNamesMap,
  ClaimEvaluatedEvent,
  ClaimId,
  ClaimReportReason,
  ClaimReportSettledEvent,
  ClaimReportedEvent,
  ClaimVisibilityState,
  type ConductReportReason,
  DEFAULT_GBIF_CHECKLIST_KEY,
  ExternalFetchFailedEvent,
  GbifChecklistKey,
  GbifTaxonId,
  GbifTaxonIdClaimEvent,
  GbifTaxonIdConflict,
  GbifTaxonMetadataReceivedEvent,
  GbifTaxonomySummary,
  HeightClaimEvent,
  HeightSummary,
  ModerationQueueItem,
  ObservationId,
  OpenPersonReportEntry,
  PersonId,
  PersonReportOutcomes,
  PersonReportedEvent,
  PersonSignedUpEvent,
  PersonStanding,
  PersonStandingDecidedEvent,
  PersonVouchedEvent,
  PlaceArticleId,
  PlaceClimateProfileComputedEvent,
  PlaceClimateSummary,
  ProfileContextId,
  ProfileContextRecordedEvent,
  ProfileContextValue,
  ResolvedDimension,
  SelectedGbifArticle,
  SelectedWikidataArticle,
  SupportedLanguage,
  TimestampMs,
  VouchWithdrawnEvent,
  VoucherHistoryEntry,
  VoucherRecordEntry,
  type VoucherRecordOutcome,
  WikidataId,
  WikidataIdClaimEvent,
  WikidataIdConflict,
  WikidataRecordReceivedEvent,
  isConductReason,
  targetKeyOf,
} from "./schemas.js"

// ─── Depots (Events from article-projections.json) ────────────────────────────

export const WikiDepots = {
  PersonSignedUp: defineDepot("PersonSignedUp", PersonSignedUpEvent),
  PersonVouched: defineDepot("PersonVouched", PersonVouchedEvent),
  VouchWithdrawn: defineDepot("VouchWithdrawn", VouchWithdrawnEvent),
  PersonReported: defineDepot("PersonReported", PersonReportedEvent),
  PersonStandingDecided: defineDepot("PersonStandingDecided", PersonStandingDecidedEvent),
  ClaimReported: defineDepot("ClaimReported", ClaimReportedEvent),
  ClaimReportSettled: defineDepot("ClaimReportSettled", ClaimReportSettledEvent),
  ClaimEvaluated: defineDepot("ClaimEvaluated", ClaimEvaluatedEvent),
  ArticleNameClaim: defineDepot("ArticleNameClaim", ArticleNameClaimEvent),
  HeightClaim: defineDepot("HeightClaim", HeightClaimEvent),
  WikidataIdClaim: defineDepot("WikidataIdClaim", WikidataIdClaimEvent),
  GbifTaxonIdClaim: defineDepot("GbifTaxonIdClaim", GbifTaxonIdClaimEvent),
  ProfileContextRecorded: defineDepot("ProfileContextRecorded", ProfileContextRecordedEvent),
  PlaceClimateProfileComputed: defineDepot(
    "PlaceClimateProfileComputed",
    PlaceClimateProfileComputedEvent,
  ),
  WikidataRecordReceived: defineDepot("WikidataRecordReceived", WikidataRecordReceivedEvent),
  GbifTaxonMetadataReceived: defineDepot(
    "GbifTaxonMetadataReceived",
    GbifTaxonMetadataReceivedEvent,
  ),
  ExternalFetchFailed: defineDepot("ExternalFetchFailed", ExternalFetchFailedEvent),
} as const

// ─── Internal Evidence & Reverse-Index Schemas ────────────────────────────────

const PersonStandingTimeline = Schema.Struct({
  bootstrapVouched: Schema.Boolean,
  vouches: Schema.Array(
    Schema.Struct({
      voucherId: PersonId,
      reason: Schema.NonEmptyString,
      vouchedAtMs: TimestampMs,
      withdrawnAtMs: Schema.NullOr(TimestampMs),
      offset: Schema.Int,
    }),
  ),
  decisions: Schema.Array(
    Schema.Struct({
      decision: Schema.Literals(["BLOCK", "UNBLOCK", "REVOKE_VOUCHES", "KEEP"]),
      reason: Schema.NonEmptyString,
      decidedByPersonId: PersonId,
      decidedAtMs: TimestampMs,
      offset: Schema.Int,
    }),
  ),
  reports: Schema.Array(
    Schema.Struct({
      reportId: Schema.NonEmptyString,
      reason: Schema.Literals(["AUTOMATED", "IMPERSONATION", "SPAM", "ABUSIVE"]),
      provenance: PersonReportedEvent.fields.provenance,
      reportedAtMs: TimestampMs,
      settled: Schema.Boolean,
    }),
  ),
})

const ClaimReportHistory = Schema.Struct({
  reports: Schema.Array(
    Schema.Struct({
      reportId: Schema.NonEmptyString,
      articleId: ArticleId,
      reason: ClaimReportReason,
      reporterId: PersonId,
      reportedAtMs: TimestampMs,
      offset: Schema.Int,
    }),
  ),
  verdicts: Schema.Array(
    Schema.Struct({
      reportIds: Schema.Array(Schema.NonEmptyString),
      verdict: Schema.Literals(["CENSOR", "KEEP", "KEEP_WITH_WARNING"]),
      note: Schema.NullOr(Schema.NonEmptyString),
      authorIds: Schema.Array(PersonId),
      settledByPersonId: PersonId,
      settledAtMs: TimestampMs,
      offset: Schema.Int,
    }),
  ),
})

const StringArraySchema = Schema.Array(Schema.String)

const WikidataClaimState = Schema.Struct({
  claimId: ClaimId,
  articleId: ArticleId,
  wikidataId: WikidataId,
  authorId: PersonId,
  claimedAtMs: TimestampMs,
  claimedOffset: Schema.Int,
  evaluationStatus: Schema.Literals(["PENDING", "APPROVED", "REJECTED"]),
  evaluationId: Schema.NullOr(Schema.NonEmptyString),
  evaluatedOffset: Schema.NullOr(Schema.Int),
})

const GbifClaimState = Schema.Struct({
  claimId: ClaimId,
  articleId: ArticleId,
  taxonId: GbifTaxonId,
  checklistKey: GbifChecklistKey,
  authorId: PersonId,
  claimedAtMs: TimestampMs,
  claimedOffset: Schema.Int,
  evaluationStatus: Schema.Literals(["PENDING", "APPROVED", "REJECTED"]),
  evaluationId: Schema.NullOr(Schema.NonEmptyString),
  evaluatedOffset: Schema.NullOr(Schema.Int),
})

const WikidataGbifLinkState = Schema.Struct({
  articleId: ArticleId,
  wikidataId: WikidataId,
  observationId: ObservationId,
  taxonId: GbifTaxonId,
  checklistKey: GbifChecklistKey,
  receivedAtMs: TimestampMs,
  receivedOffset: Schema.Int,
})

const FailedExternalFetchRecord = Schema.Struct({
  articleId: ArticleId,
  targetKind: Schema.Literals(["WIKIDATA", "GBIF"]),
  targetId: Schema.NonEmptyString,
  checklistKey: Schema.NullOr(GbifChecklistKey),
  errorKind: Schema.Literals(["NOT_FOUND", "REDIRECTED"]),
  failedAtMs: TimestampMs,
})

const HeightClaimsBucket = Schema.Struct({
  cultivarParentArticleId: Schema.NullOr(ArticleId),
  claims: Schema.Array(HeightClaimEvent),
})

const NameClaimsBucket = Schema.Struct({
  claims: Schema.Array(ArticleNameClaimEvent),
  wikidataLabels: Schema.NullOr(
    Schema.Struct({
      observationId: ObservationId,
      wikidataId: WikidataId,
      labels: Schema.Record(Schema.NonEmptyString, Schema.NonEmptyString),
    }),
  ),
})

// ─── PStates (Public Properties + Internal Reverse Indexes) ───────────────────

export const WikiPStates = {
  // Person standing & trust graph
  StandingByPersonId: definePState("StandingByPersonId", {
    keySchema: PersonId,
    valueSchema: PersonStanding,
  }),
  VouchesByVoucherId: definePState("VouchesByVoucherId", {
    keySchema: PersonId,
    valueSchema: Schema.Array(VoucherHistoryEntry),
  }),
  OpenPersonReportsByPersonId: definePState("OpenPersonReportsByPersonId", {
    keySchema: PersonId,
    valueSchema: Schema.Array(OpenPersonReportEntry),
  }),
  _PersonStandingTimeline: definePState("_PersonStandingTimeline", {
    keySchema: PersonId,
    valueSchema: PersonStandingTimeline,
    visibility: "internal",
  }),

  // Claim visibility & report outcomes
  ClaimVisibilityById: definePState("ClaimVisibilityById", {
    keySchema: Schema.NonEmptyString,
    valueSchema: ClaimVisibilityState,
  }),
  ReportOutcomesByPersonId: definePState("ReportOutcomesByPersonId", {
    keySchema: PersonId,
    valueSchema: PersonReportOutcomes,
  }),
  _ClaimReportHistory: definePState("_ClaimReportHistory", {
    keySchema: Schema.NonEmptyString,
    valueSchema: ClaimReportHistory,
    visibility: "internal",
  }),
  _TargetsByReporterId: definePState("_TargetsByReporterId", {
    keySchema: PersonId,
    valueSchema: StringArraySchema,
    visibility: "internal",
  }),

  // Voucher accountability
  VoucherRecordsByPersonId: definePState("VoucherRecordsByPersonId", {
    keySchema: PersonId,
    valueSchema: Schema.Array(VoucherRecordEntry),
  }),

  // Contexts & climate
  ProfileContextsById: definePState("ProfileContextsById", {
    keySchema: ProfileContextId,
    valueSchema: ProfileContextValue,
  }),
  ClimateProfilesByPlaceId: definePState("ClimateProfilesByPlaceId", {
    keySchema: PlaceArticleId,
    valueSchema: PlaceClimateSummary,
  }),
  ContextDimensionsById: definePState("ContextDimensionsById", {
    keySchema: ProfileContextId,
    valueSchema: Schema.Array(ResolvedDimension),
  }),

  // External ID selections & conflicts
  ArticlesByWikidataId: definePState("ArticlesByWikidataId", {
    keySchema: WikidataId,
    valueSchema: SelectedWikidataArticle,
  }),
  WikidataIdConflicts: definePState("WikidataIdConflicts", {
    keySchema: WikidataId,
    valueSchema: WikidataIdConflict,
  }),
  _WikidataIdClaims: definePState("_WikidataIdClaims", {
    keySchema: ClaimId,
    valueSchema: WikidataClaimState,
    visibility: "internal",
  }),

  ArticlesByGbifTaxonId: definePState("ArticlesByGbifTaxonId", {
    keySchema: GbifTaxonId,
    valueSchema: SelectedGbifArticle,
  }),
  GbifTaxonIdConflicts: definePState("GbifTaxonIdConflicts", {
    keySchema: GbifTaxonId,
    valueSchema: GbifTaxonIdConflict,
  }),
  _GbifIdClaims: definePState("_GbifIdClaims", {
    keySchema: ClaimId,
    valueSchema: GbifClaimState,
    visibility: "internal",
  }),
  _WikidataGbifLinks: definePState("_WikidataGbifLinks", {
    keySchema: ArticleId,
    valueSchema: WikidataGbifLinkState,
    visibility: "internal",
  }),

  // GBIF observations & taxonomy
  GbifObservationsById: definePState("GbifObservationsById", {
    keySchema: ObservationId,
    valueSchema: GbifTaxonMetadataReceivedEvent,
  }),
  GbifTaxonomyByArticleId: definePState("GbifTaxonomyByArticleId", {
    keySchema: ArticleId,
    valueSchema: GbifTaxonomySummary,
  }),

  // Names & Heights (with reverse indexes for O(affected) retraction!)
  NamesByArticleId: definePState("NamesByArticleId", {
    keySchema: ArticleId,
    valueSchema: ArticleNamesMap,
  }),
  _NameClaimsByArticle: definePState("_NameClaimsByArticle", {
    keySchema: ArticleId,
    valueSchema: NameClaimsBucket,
    visibility: "internal",
  }),
  _NameArticlesByAuthor: definePState("_NameArticlesByAuthor", {
    keySchema: PersonId,
    valueSchema: StringArraySchema,
    visibility: "internal",
  }),
  _NameArticlesByTarget: definePState("_NameArticlesByTarget", {
    keySchema: Schema.NonEmptyString,
    valueSchema: StringArraySchema,
    visibility: "internal",
  }),

  HeightSummariesByArticleId: definePState("HeightSummariesByArticleId", {
    keySchema: ArticleId,
    valueSchema: HeightSummary,
  }),
  _HeightClaimsByArticle: definePState("_HeightClaimsByArticle", {
    keySchema: ArticleId,
    valueSchema: HeightClaimsBucket,
    visibility: "internal",
  }),
  _HeightArticlesByAuthor: definePState("_HeightArticlesByAuthor", {
    keySchema: PersonId,
    valueSchema: StringArraySchema,
    visibility: "internal",
  }),
  _HeightArticlesByTarget: definePState("_HeightArticlesByTarget", {
    keySchema: Schema.NonEmptyString,
    valueSchema: StringArraySchema,
    visibility: "internal",
  }),
  _CultivarChildrenByParent: definePState("_CultivarChildrenByParent", {
    keySchema: ArticleId,
    valueSchema: StringArraySchema,
    visibility: "internal",
  }),

  // External fetch failures & moderation queue
  _FailedExternalFetches: definePState("_FailedExternalFetches", {
    keySchema: Schema.NonEmptyString,
    valueSchema: FailedExternalFetchRecord,
    visibility: "internal",
  }),
  ModerationQueue: definePState("ModerationQueue", {
    keySchema: Schema.Literal("global"),
    valueSchema: Schema.Array(ModerationQueueItem),
  }),

  // Final assembled article projection
  ArticleDocument: definePState("ArticleDocument", {
    keySchema: ArticleId,
    valueSchema: ArticleDocumentValue,
  }),
} as const

// ─── External Provider Port (Injected for Reactive Triggers & DST) ────────────

export interface ExternalDataProviders {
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

export const defaultNoopExternalProviders: ExternalDataProviders = {
  fetchWikidataEntity: () => Effect.fail({ kind: "NOT_FOUND" }),
  fetchGbifTaxonMetadata: () => Effect.fail({ kind: "NOT_FOUND" }),
}

// ─── Trigger Payload Schemas ──────────────────────────────────────────────────

const FetchWikidataPayload = Schema.Struct({
  articleId: ArticleId,
  wikidataId: WikidataId,
  provenance: SelectedWikidataArticle.fields.provenance,
})

const FetchGbifPayload = Schema.Struct({
  articleId: ArticleId,
  taxonId: GbifTaxonId,
  checklistKey: GbifChecklistKey,
  provenance: SelectedGbifArticle.fields.provenance,
})

// ─── Pure Helper Functions ────────────────────────────────────────────────────

const addUnique = (items: readonly string[], value: string): readonly string[] =>
  items.includes(value) ? items : [...items, value]

const isHiddenVisibility = (visibility: Option.Option<ClaimVisibilityState>): boolean =>
  Option.isSome(visibility) &&
  (visibility.value._tag === "HIDDEN_BY_OPEN_REPORT" ||
    visibility.value._tag === "HIDDEN_BY_VERDICT")

const warningNoteOf = (visibility: Option.Option<ClaimVisibilityState>): string | null =>
  Option.isSome(visibility) && visibility.value._tag === "WARNED" ? visibility.value.note : null

function deriveStandingFromTimeline(timeline: typeof PersonStandingTimeline.Type): PersonStanding {
  let lastBlock: (typeof timeline.decisions)[number] | undefined
  let lastRevokeOffset = 0
  for (const decision of timeline.decisions) {
    if (decision.decision === "BLOCK") {
      lastBlock = decision
    } else if (decision.decision === "UNBLOCK") {
      lastBlock = undefined
    } else if (decision.decision === "REVOKE_VOUCHES") {
      lastRevokeOffset = decision.offset
    }
  }

  if (lastBlock !== undefined) {
    return {
      _tag: "BLOCKED",
      reason: lastBlock.reason,
      decidedByPersonId: lastBlock.decidedByPersonId,
      decidedAtMs: lastBlock.decidedAtMs,
    }
  }

  const activeVouches = timeline.vouches
    .filter((vouch) => vouch.offset > lastRevokeOffset && vouch.withdrawnAtMs === null)
    .map((vouch) => ({
      voucherId: vouch.voucherId,
      reason: vouch.reason,
      vouchedAtMs: vouch.vouchedAtMs,
    }))

  if (activeVouches.length > 0) {
    return { _tag: "VOUCHED", vouches: activeVouches }
  }

  if (timeline.bootstrapVouched && lastRevokeOffset === 0) {
    return { _tag: "VOUCHED", vouches: [] }
  }

  return { _tag: "UNVOUCHED" }
}

const DAY_MS = 24 * 60 * 60 * 1000

export function computeVouchAllowance(
  records: readonly VoucherRecordEntry[],
  nowMs: number,
): { readonly maxVouches: number; readonly windowMs: number; readonly usedInWindow: number } {
  const maturedGoodVouches = records.filter(
    (record) =>
      nowMs - record.vouchedAtMs >= 30 * DAY_MS &&
      record.outcome._tag !== "BLOCKED" &&
      record.outcome._tag !== "REVOKED",
  )
  const hasAnyBlocked = records.some((record) => record.outcome._tag === "BLOCKED")
  const trusted = maturedGoodVouches.length >= 4 && !hasAnyBlocked

  const maxVouches = trusted ? 3 : 1
  const windowMs = trusted ? 7 * DAY_MS : 14 * DAY_MS
  // Withdrawn vouches still count toward the voucher's allowance window.
  const usedInWindow = records.filter((record) => nowMs - record.vouchedAtMs < windowMs).length
  return { maxVouches, windowMs, usedInWindow }
}

// ─── Wiki Rama Module Factory ─────────────────────────────────────────────────

export interface VouchForPersonInput {
  readonly voucherId: PersonId
  readonly vouchedPersonId: PersonId
  readonly reason: string
  readonly commandId: string
}

export function createWikiModule(
  providers: ExternalDataProviders = defaultNoopExternalProviders,
) {
  // ── Reactive Triggers (Excluded from Dataflow Cycle Check) ──

  const FetchWikidataEntity = defineReactiveTrigger({
    name: "FetchWikidataEntity",
    payloadSchema: FetchWikidataPayload,
    readPStates: [WikiPStates.ArticlesByWikidataId],
    emitDepots: [WikiDepots.WikidataRecordReceived, WikiDepots.ExternalFetchFailed],
    maxRetries: 3,
    run: ({ idempotencyKey, payload, emit }) =>
      Effect.gen(function* () {
        const result = yield* providers
          .fetchWikidataEntity({
            wikidataId: payload.wikidataId,
            articleId: payload.articleId,
          })
          .pipe(
            Effect.map((data) => ({ ok: true as const, data })),
            Effect.catch((err) => Effect.succeed({ ok: false as const, err })),
          )

        if (!result.ok) {
          if (result.err.kind === "TRANSIENT") {
            return yield* Effect.fail<TriggerExecutionError>({
              permanent: false,
              message: result.err.message,
            })
          }
          const nowMs = yield* Clock.currentTimeMillis
          yield* emit(
            WikiDepots.ExternalFetchFailed,
            {
              target: { _tag: "WIKIDATA", wikidataId: payload.wikidataId },
              articleId: payload.articleId,
              failedAtMs: nowMs,
              error:
                result.err.kind === "NOT_FOUND"
                  ? { _tag: "NOT_FOUND" }
                  : { _tag: "REDIRECTED", redirectedToWikidataId: result.err.redirectedToWikidataId },
            },
            `fail:${idempotencyKey}`,
          )
          return
        }

        const nowMs = yield* Clock.currentTimeMillis
        const filteredLabels: Record<string, string> = {}
        for (const lang of ["pt", "en", "es"] as const) {
          const val = result.data.labels[lang]
          if (val !== undefined && val.trim() !== "") filteredLabels[lang] = val
        }

        yield* emit(
          WikiDepots.WikidataRecordReceived,
          {
            observationId: `wd-obs:${idempotencyKey}`,
            wikidataSelection: {
              wikidataId: payload.wikidataId,
              articleId: payload.articleId,
              provenance: payload.provenance,
            },
            fetchedAtMs: nowMs,
            lastrevid: result.data.lastrevid,
            labels: filteredLabels,
            gbifTaxonIds: [...result.data.gbifTaxonIds],
          },
          `ok:${idempotencyKey}`,
        )
      }),
  })

  const FetchGbifTaxonData = defineReactiveTrigger({
    name: "FetchGbifTaxonData",
    payloadSchema: FetchGbifPayload,
    readPStates: [WikiPStates.ArticlesByGbifTaxonId],
    emitDepots: [WikiDepots.GbifTaxonMetadataReceived, WikiDepots.ExternalFetchFailed],
    maxRetries: 3,
    run: ({ idempotencyKey, payload, emit }) =>
      Effect.gen(function* () {
        const result = yield* providers
          .fetchGbifTaxonMetadata({
            taxonId: payload.taxonId,
            checklistKey: payload.checklistKey,
            articleId: payload.articleId,
          })
          .pipe(
            Effect.map((data) => ({ ok: true as const, data })),
            Effect.catch((err) => Effect.succeed({ ok: false as const, err })),
          )

        if (!result.ok) {
          if (result.err.kind === "TRANSIENT") {
            return yield* Effect.fail<TriggerExecutionError>({
              permanent: false,
              message: result.err.message,
            })
          }
          const nowMs = yield* Clock.currentTimeMillis
          yield* emit(
            WikiDepots.ExternalFetchFailed,
            {
              target: {
                _tag: "GBIF",
                taxonId: payload.taxonId,
                checklistKey: payload.checklistKey,
              },
              articleId: payload.articleId,
              failedAtMs: nowMs,
              error: { _tag: "NOT_FOUND" },
            },
            `fail:${idempotencyKey}`,
          )
          return
        }

        const nowMs = yield* Clock.currentTimeMillis
        yield* emit(
          WikiDepots.GbifTaxonMetadataReceived,
          {
            observationId: `gbif-obs:${idempotencyKey}`,
            taxonSelection: {
              taxonId: payload.taxonId,
              articleId: payload.articleId,
              provenance: payload.provenance,
              checklistKey: payload.checklistKey,
            },
            fetchedAtMs: nowMs,
            scientificName: result.data.scientificName,
            taxonRank: result.data.taxonRank,
            classification: [...result.data.classification],
            vernacularNames: [...result.data.vernacularNames],
          },
          `ok:${idempotencyKey}`,
        )
      }),
  })

  // ── Guarded Command Trigger: VouchForPerson ──

  const VouchForPerson = defineGuardedCommand<
    "VouchForPerson",
    VouchForPersonInput,
    { readonly offset: number; readonly deduplicated: boolean }
  >({
    name: "VouchForPerson",
    readPStates: [
      WikiPStates.StandingByPersonId,
      WikiPStates.VoucherRecordsByPersonId,
      WikiPStates.VouchesByVoucherId,
    ],
    emitDepots: [WikiDepots.PersonVouched],
    run: ({ input, nowMs, read, emit }) =>
      Effect.gen(function* () {
        if (input.voucherId === input.vouchedPersonId) {
          return yield* Effect.fail(
            new CommandRejectedError({
              commandName: "VouchForPerson",
              reason: "A person cannot vouch for themselves.",
            }),
          )
        }

        const voucherStanding = yield* read(WikiPStates.StandingByPersonId, input.voucherId)
        if (Option.isNone(voucherStanding) || voucherStanding.value._tag !== "VOUCHED") {
          return yield* Effect.fail(
            new CommandRejectedError({
              commandName: "VouchForPerson",
              reason: `Voucher "${input.voucherId}" is not currently VOUCHED.`,
            }),
          )
        }

        const targetStanding = yield* read(WikiPStates.StandingByPersonId, input.vouchedPersonId)
        if (Option.isSome(targetStanding) && targetStanding.value._tag === "BLOCKED") {
          return yield* Effect.fail(
            new CommandRejectedError({
              commandName: "VouchForPerson",
              reason: `Target "${input.vouchedPersonId}" is currently BLOCKED.`,
            }),
          )
        }

        const existingVouches = Option.getOrElse(
          yield* read(WikiPStates.VouchesByVoucherId, input.voucherId),
          () => [],
        )
        const alreadyActivelyVouched = existingVouches.some(
          (entry) =>
            entry.vouchedPersonId === input.vouchedPersonId && entry.withdrawnAtMs === null,
        )
        if (alreadyActivelyVouched) {
          return yield* Effect.fail(
            new CommandRejectedError({
              commandName: "VouchForPerson",
              reason: `Voucher "${input.voucherId}" has already vouched for "${input.vouchedPersonId}".`,
            }),
          )
        }

        const voucherRecords = Option.getOrElse(
          yield* read(WikiPStates.VoucherRecordsByPersonId, input.voucherId),
          () => [],
        )
        const allowance = computeVouchAllowance(voucherRecords, nowMs)
        if (allowance.usedInWindow >= allowance.maxVouches) {
          return yield* Effect.fail(
            new CommandRejectedError({
              commandName: "VouchForPerson",
              reason: `Allowance exhausted (${allowance.usedInWindow}/${allowance.maxVouches} used in window).`,
            }),
          )
        }

        return yield* emit(
          WikiDepots.PersonVouched,
          {
            voucherId: input.voucherId,
            vouchedPersonId: input.vouchedPersonId,
            reason: input.reason,
            vouchedAtMs: nowMs,
          },
          input.commandId,
        )
      }),
  })

  // ── 1. ResolvePersonStanding ──

  const ResolvePersonStanding = defineTransformation({
    id: "ResolvePersonStanding",
    inputDepots: [
      WikiDepots.PersonSignedUp,
      WikiDepots.PersonVouched,
      WikiDepots.VouchWithdrawn,
      WikiDepots.PersonReported,
      WikiDepots.PersonStandingDecided,
    ],
    inputPStates: [],
    outputPStates: [
      WikiPStates.StandingByPersonId,
      WikiPStates.VouchesByVoucherId,
      WikiPStates.OpenPersonReportsByPersonId,
      WikiPStates._PersonStandingTimeline,
    ],
    run: (ctx) =>
      Effect.gen(function* () {
        type PersonEvent =
          | { readonly kind: "signedUp"; readonly offset: number; readonly payload: PersonSignedUpEvent }
          | { readonly kind: "vouched"; readonly offset: number; readonly payload: PersonVouchedEvent }
          | { readonly kind: "withdrawn"; readonly offset: number; readonly payload: VouchWithdrawnEvent }
          | { readonly kind: "reported"; readonly offset: number; readonly payload: PersonReportedEvent }
          | { readonly kind: "decided"; readonly offset: number; readonly payload: PersonStandingDecidedEvent }

        const ordered: PersonEvent[] = [
          ...ctx.records(WikiDepots.PersonSignedUp).map((r) => ({ kind: "signedUp" as const, offset: r.offset, payload: r.payload })),
          ...ctx.records(WikiDepots.PersonVouched).map((r) => ({ kind: "vouched" as const, offset: r.offset, payload: r.payload })),
          ...ctx.records(WikiDepots.VouchWithdrawn).map((r) => ({ kind: "withdrawn" as const, offset: r.offset, payload: r.payload })),
          ...ctx.records(WikiDepots.PersonReported).map((r) => ({ kind: "reported" as const, offset: r.offset, payload: r.payload })),
          ...ctx.records(WikiDepots.PersonStandingDecided).map((r) => ({ kind: "decided" as const, offset: r.offset, payload: r.payload })),
        ].sort((left, right) => left.offset - right.offset)

        const affectedPeople = new Set<PersonId>()
        const affectedVouchers = new Set<PersonId>()

        const loadTimeline = (personId: PersonId) =>
          ctx.read(WikiPStates._PersonStandingTimeline, personId).pipe(
            Effect.map((opt) =>
              Option.getOrElse(opt, () => ({
                bootstrapVouched: false,
                vouches: [],
                decisions: [],
                reports: [],
              })),
            ),
          )

        for (const item of ordered) {
          if (item.kind === "signedUp") {
            const timeline = yield* loadTimeline(item.payload.personId)
            const next = {
              ...timeline,
              bootstrapVouched: timeline.bootstrapVouched || Boolean(item.payload.bootstrapVouched),
            }
            yield* ctx.write(WikiPStates._PersonStandingTimeline, item.payload.personId, next)
            affectedPeople.add(item.payload.personId)
          } else if (item.kind === "vouched") {
            const timeline = yield* loadTimeline(item.payload.vouchedPersonId)
            const next = {
              ...timeline,
              vouches: [
                ...timeline.vouches,
                {
                  voucherId: item.payload.voucherId,
                  reason: item.payload.reason,
                  vouchedAtMs: item.payload.vouchedAtMs,
                  withdrawnAtMs: null,
                  offset: item.offset,
                },
              ],
            }
            yield* ctx.write(WikiPStates._PersonStandingTimeline, item.payload.vouchedPersonId, next)
            affectedPeople.add(item.payload.vouchedPersonId)

            const voucherEntries = Option.getOrElse(
              yield* ctx.read(WikiPStates.VouchesByVoucherId, item.payload.voucherId),
              () => [],
            )
            yield* ctx.write(WikiPStates.VouchesByVoucherId, item.payload.voucherId, [
              ...voucherEntries,
              {
                vouchedPersonId: item.payload.vouchedPersonId,
                vouchedAtMs: item.payload.vouchedAtMs,
                withdrawnAtMs: null,
              },
            ])
            affectedVouchers.add(item.payload.voucherId)
          } else if (item.kind === "withdrawn") {
            const timeline = yield* loadTimeline(item.payload.vouchedPersonId)
            let updated = false
            const vouches = timeline.vouches.map((vouch) => {
              if (
                !updated &&
                vouch.voucherId === item.payload.voucherId &&
                vouch.withdrawnAtMs === null
              ) {
                updated = true
                return { ...vouch, withdrawnAtMs: item.payload.withdrawnAtMs }
              }
              return vouch
            })
            yield* ctx.write(WikiPStates._PersonStandingTimeline, item.payload.vouchedPersonId, {
              ...timeline,
              vouches,
            })
            affectedPeople.add(item.payload.vouchedPersonId)

            const voucherEntries = Option.getOrElse(
              yield* ctx.read(WikiPStates.VouchesByVoucherId, item.payload.voucherId),
              () => [],
            )
            let updatedVoucherEntry = false
            const nextVoucherEntries = voucherEntries.map((entry) => {
              if (
                !updatedVoucherEntry &&
                entry.vouchedPersonId === item.payload.vouchedPersonId &&
                entry.withdrawnAtMs === null
              ) {
                updatedVoucherEntry = true
                return { ...entry, withdrawnAtMs: item.payload.withdrawnAtMs }
              }
              return entry
            })
            yield* ctx.write(
              WikiPStates.VouchesByVoucherId,
              item.payload.voucherId,
              nextVoucherEntries,
            )
            affectedVouchers.add(item.payload.voucherId)
          } else if (item.kind === "reported") {
            const timeline = yield* loadTimeline(item.payload.personId)
            yield* ctx.write(WikiPStates._PersonStandingTimeline, item.payload.personId, {
              ...timeline,
              reports: [
                ...timeline.reports,
                {
                  reportId: item.payload.reportId,
                  reason: item.payload.reason,
                  provenance: item.payload.provenance,
                  reportedAtMs: item.payload.reportedAtMs,
                  settled: false,
                },
              ],
            })
            affectedPeople.add(item.payload.personId)
          } else {
            const timeline = yield* loadTimeline(item.payload.personId)
            const settledSet = new Set(item.payload.settlesReportIds)
            yield* ctx.write(WikiPStates._PersonStandingTimeline, item.payload.personId, {
              ...timeline,
              decisions: [
                ...timeline.decisions,
                {
                  decision: item.payload.decision,
                  reason: item.payload.reason,
                  decidedByPersonId: item.payload.decidedByPersonId,
                  decidedAtMs: item.payload.decidedAtMs,
                  offset: item.offset,
                },
              ],
              reports: timeline.reports.map((report) =>
                settledSet.has(report.reportId) ? { ...report, settled: true } : report,
              ),
            })
            affectedPeople.add(item.payload.personId)
          }
        }

        for (const personId of affectedPeople) {
          const timeline = yield* loadTimeline(personId)
          const standing = deriveStandingFromTimeline(timeline)
          yield* ctx.write(WikiPStates.StandingByPersonId, personId, standing)

          const openReports = timeline.reports
            .filter((report) => !report.settled)
            .map((report) => ({
              reportId: report.reportId,
              reason: report.reason,
              provenance: report.provenance,
              reportedAtMs: report.reportedAtMs,
            }))
          if (openReports.length > 0) {
            yield* ctx.write(WikiPStates.OpenPersonReportsByPersonId, personId, openReports)
          } else {
            yield* ctx.remove(WikiPStates.OpenPersonReportsByPersonId, personId)
          }
        }
      }),
  })

  // ── 2. ResolveClaimVisibility ──

  const ResolveClaimVisibility = defineTransformation({
    id: "ResolveClaimVisibility",
    inputDepots: [WikiDepots.ClaimReported, WikiDepots.ClaimReportSettled],
    inputPStates: [WikiPStates.StandingByPersonId],
    outputPStates: [
      WikiPStates.ClaimVisibilityById,
      WikiPStates.ReportOutcomesByPersonId,
      WikiPStates._ClaimReportHistory,
      WikiPStates._TargetsByReporterId,
    ],
    run: (ctx) =>
      Effect.gen(function* () {
        const affectedTargets = new Set<string>()
        const affectedPeopleForOutcomes = new Set<PersonId>()

        type ReportEvent =
          | { readonly kind: "reported"; readonly offset: number; readonly payload: ClaimReportedEvent }
          | { readonly kind: "settled"; readonly offset: number; readonly payload: ClaimReportSettledEvent }

        const ordered: ReportEvent[] = [
          ...ctx.records(WikiDepots.ClaimReported).map((r) => ({ kind: "reported" as const, offset: r.offset, payload: r.payload })),
          ...ctx.records(WikiDepots.ClaimReportSettled).map((r) => ({ kind: "settled" as const, offset: r.offset, payload: r.payload })),
        ].sort((left, right) => left.offset - right.offset)

        for (const item of ordered) {
          const key = targetKeyOf(item.payload.target)
          affectedTargets.add(key)
          const existing = Option.getOrElse(
            yield* ctx.read(WikiPStates._ClaimReportHistory, key),
            () => ({ reports: [], verdicts: [] }),
          )
          if (item.kind === "reported") {
            yield* ctx.write(WikiPStates._ClaimReportHistory, key, {
              ...existing,
              reports: [
                ...existing.reports,
                {
                  reportId: item.payload.reportId,
                  articleId: item.payload.articleId,
                  reason: item.payload.reason,
                  reporterId: item.payload.reporterId,
                  reportedAtMs: item.payload.reportedAtMs,
                  offset: item.offset,
                },
              ],
            })
            const reporterTargets = Option.getOrElse(
              yield* ctx.read(WikiPStates._TargetsByReporterId, item.payload.reporterId),
              () => [],
            )
            yield* ctx.write(
              WikiPStates._TargetsByReporterId,
              item.payload.reporterId,
              addUnique(reporterTargets, key),
            )
            affectedPeopleForOutcomes.add(item.payload.reporterId)
          } else {
            yield* ctx.write(WikiPStates._ClaimReportHistory, key, {
              ...existing,
              verdicts: [
                ...existing.verdicts,
                {
                  reportIds: [...item.payload.reportIds],
                  verdict: item.payload.verdict,
                  note: item.payload.note,
                  authorIds: [...item.payload.authorIds],
                  settledByPersonId: item.payload.settledByPersonId,
                  settledAtMs: item.payload.settledAtMs,
                  offset: item.offset,
                },
              ],
            })
            for (const authorId of item.payload.authorIds) {
              affectedPeopleForOutcomes.add(authorId)
            }
          }
        }

        // If any reporter's standing changed (e.g. BLOCKED or UNBLOCKED), re-evaluate their reported targets!
        for (const personId of ctx.changedKeys(WikiPStates.StandingByPersonId)) {
          const targets = Option.getOrElse(
            yield* ctx.read(WikiPStates._TargetsByReporterId, personId),
            () => [],
          )
          for (const target of targets) {
            affectedTargets.add(target)
          }
          affectedPeopleForOutcomes.add(personId)
        }

        const standings = yield* ctx.readAll(WikiPStates.StandingByPersonId)
        const isReporterBlocked = (reporterId: PersonId) =>
          standings.get(reporterId)?._tag === "BLOCKED"

        for (const targetKey of affectedTargets) {
          const history = Option.getOrElse(
            yield* ctx.read(WikiPStates._ClaimReportHistory, targetKey),
            () => ({ reports: [], verdicts: [] }),
          )
          const latestVerdict = history.verdicts[history.verdicts.length - 1]
          const latestVerdictOffset = latestVerdict?.offset ?? 0

          // Reasons already settled by the latest verdict.
          const settledReasons = new Set<ClaimReportReason>()
          if (latestVerdict !== undefined) {
            for (const report of history.reports) {
              if (report.offset < latestVerdictOffset) {
                settledReasons.add(report.reason)
              }
            }
          }

          // Open reports: after latest verdict, from non-blocked reporters, and new reason if verdict exists.
          const openReports = history.reports
            .filter(
              (report) =>
                report.offset > latestVerdictOffset &&
                !isReporterBlocked(report.reporterId) &&
                (latestVerdict === undefined || !settledReasons.has(report.reason)),
            )
            .map((report) => ({
              reportId: report.reportId,
              reason: report.reason,
              reporterId: report.reporterId,
              reportedAtMs: report.reportedAtMs,
            }))

          const hasOpenConduct = openReports.some((report) => isConductReason(report.reason))

          if (hasOpenConduct) {
            yield* ctx.write(WikiPStates.ClaimVisibilityById, targetKey, {
              _tag: "HIDDEN_BY_OPEN_REPORT",
              openReports,
            })
          } else if (latestVerdict !== undefined && latestVerdict.verdict === "CENSOR") {
            yield* ctx.write(WikiPStates.ClaimVisibilityById, targetKey, {
              _tag: "HIDDEN_BY_VERDICT",
              settledByReportIds: latestVerdict.reportIds,
              openReports,
            })
          } else if (
            latestVerdict !== undefined &&
            latestVerdict.verdict === "KEEP_WITH_WARNING"
          ) {
            yield* ctx.write(WikiPStates.ClaimVisibilityById, targetKey, {
              _tag: "WARNED",
              note: latestVerdict.note ?? "Moderator warning",
              settledByReportIds: latestVerdict.reportIds,
              openReports,
            })
          } else if (openReports.length > 0) {
            yield* ctx.write(WikiPStates.ClaimVisibilityById, targetKey, {
              _tag: "UNDER_REVIEW",
              openReports,
            })
          } else {
            yield* ctx.remove(WikiPStates.ClaimVisibilityById, targetKey)
          }
        }

        // Recompute ReportOutcomesByPersonId cleanly across all histories when any target or reporter changed.
        if (affectedTargets.size > 0 || affectedPeopleForOutcomes.size > 0) {
          const allHistories = yield* ctx.readAll(WikiPStates._ClaimReportHistory)
          const outcomesByPerson = new Map<
            PersonId,
            {
              upheldConductVerdicts: {
                targetKey: string
                reportIds: string[]
                reasons: ConductReportReason[]
                settledAtMs: number
              }[]
              upheld: number
              kept: number
              open: number
            }
          >()

          const ensurePerson = (personId: PersonId) => {
            let entry = outcomesByPerson.get(personId)
            if (entry === undefined) {
              entry = { upheldConductVerdicts: [], upheld: 0, kept: 0, open: 0 }
              outcomesByPerson.set(personId, entry)
            }
            return entry
          }

          for (const [targetKey, history] of allHistories) {
            const reportById = new Map(history.reports.map((report) => [report.reportId, report]))
            const latestVerdict = history.verdicts[history.verdicts.length - 1]
            const latestVerdictOffset = latestVerdict?.offset ?? 0

            for (const verdict of history.verdicts) {
              const settledReports = verdict.reportIds
                .map((id) => reportById.get(id))
                .filter((r): r is NonNullable<typeof r> => r !== undefined)
              const conductReasons = [
                ...new Set(
                  settledReports
                    .map((r) => r.reason)
                    .filter((reason): reason is ConductReportReason => isConductReason(reason)),
                ),
              ]

              if (verdict.verdict === "CENSOR" && conductReasons.length > 0) {
                for (const authorId of verdict.authorIds) {
                  ensurePerson(authorId).upheldConductVerdicts.push({
                    targetKey,
                    reportIds: [...verdict.reportIds],
                    reasons: conductReasons,
                    settledAtMs: verdict.settledAtMs,
                  })
                }
              }

              for (const report of settledReports) {
                const reporter = ensurePerson(report.reporterId)
                if (verdict.verdict === "CENSOR") reporter.upheld += 1
                else reporter.kept += 1
              }
            }

            const settledReasons = new Set<ClaimReportReason>()
            if (latestVerdict !== undefined) {
              for (const report of history.reports) {
                if (report.offset < latestVerdictOffset) settledReasons.add(report.reason)
              }
            }

            for (const report of history.reports) {
              if (
                report.offset > latestVerdictOffset &&
                !isReporterBlocked(report.reporterId) &&
                (latestVerdict === undefined || !settledReasons.has(report.reason))
              ) {
                ensurePerson(report.reporterId).open += 1
              }
            }
          }

          const existingOutcomeKeys = yield* ctx.readAll(WikiPStates.ReportOutcomesByPersonId)
          for (const existingKey of existingOutcomeKeys.keys()) {
            if (!outcomesByPerson.has(existingKey)) {
              yield* ctx.remove(WikiPStates.ReportOutcomesByPersonId, existingKey)
            }
          }
          for (const [personId, entry] of outcomesByPerson) {
            yield* ctx.write(WikiPStates.ReportOutcomesByPersonId, personId, {
              upheldConductVerdicts: entry.upheldConductVerdicts,
              reports: { upheld: entry.upheld, kept: entry.kept, open: entry.open },
            })
          }
        }
      }),
  })

  // ── 3. SummarizeVoucherRecords ──

  const SummarizeVoucherRecords = defineTransformation({
    id: "SummarizeVoucherRecords",
    inputDepots: [],
    inputPStates: [
      WikiPStates.VouchesByVoucherId,
      WikiPStates.StandingByPersonId,
      WikiPStates.ReportOutcomesByPersonId,
      WikiPStates._PersonStandingTimeline,
    ],
    outputPStates: [WikiPStates.VoucherRecordsByPersonId],
    run: (ctx) =>
      Effect.gen(function* () {
        const allVouches = yield* ctx.readAll(WikiPStates.VouchesByVoucherId)
        const allStandings = yield* ctx.readAll(WikiPStates.StandingByPersonId)
        const allTimelines = yield* ctx.readAll(WikiPStates._PersonStandingTimeline)
        const allOutcomes = yield* ctx.readAll(WikiPStates.ReportOutcomesByPersonId)

        for (const [voucherId, vouches] of allVouches) {
          const records: VoucherRecordEntry[] = vouches.map((vouch) => {
            const cutoffMs = vouch.withdrawnAtMs ?? Number.POSITIVE_INFINITY
            const timeline = allTimelines.get(vouch.vouchedPersonId)
            const standing = allStandings.get(vouch.vouchedPersonId)
            const reportOutcomes = allOutcomes.get(vouch.vouchedPersonId)

            const blockBeforeCutoff = timeline?.decisions.find(
              (d) =>
                d.decision === "BLOCK" &&
                d.decidedAtMs >= vouch.vouchedAtMs &&
                d.decidedAtMs <= cutoffMs,
            )
            const revokeBeforeCutoff = timeline?.decisions.find(
              (d) =>
                d.decision === "REVOKE_VOUCHES" &&
                d.decidedAtMs >= vouch.vouchedAtMs &&
                d.decidedAtMs <= cutoffMs,
            )
            const conductBeforeCutoff = (reportOutcomes?.upheldConductVerdicts ?? []).filter(
              (v) => v.settledAtMs >= vouch.vouchedAtMs && v.settledAtMs <= cutoffMs,
            )

            // Precedence from article-projections.json:
            // BLOCKED > REVOKED > UPHELD_CONDUCT_VERDICTS > WITHDRAWN > IN_GOOD_STANDING.
            // Outcomes after withdrawal do not count against the voucher.
            let outcome: VoucherRecordOutcome
            if (blockBeforeCutoff !== undefined) {
              outcome = {
                _tag: "BLOCKED",
                reason: blockBeforeCutoff.reason,
                blockedAtMs: blockBeforeCutoff.decidedAtMs,
              }
            } else if (
              standing?._tag === "BLOCKED" &&
              standing.decidedAtMs >= vouch.vouchedAtMs &&
              standing.decidedAtMs <= cutoffMs
            ) {
              outcome = {
                _tag: "BLOCKED",
                reason: standing.reason,
                blockedAtMs: standing.decidedAtMs,
              }
            } else if (revokeBeforeCutoff !== undefined) {
              outcome = {
                _tag: "REVOKED",
                revokedAtMs: revokeBeforeCutoff.decidedAtMs,
              }
            } else if (conductBeforeCutoff.length > 0) {
              outcome = {
                _tag: "UPHELD_CONDUCT_VERDICTS",
                targetKeys: conductBeforeCutoff.map((v) => v.targetKey),
              }
            } else if (vouch.withdrawnAtMs !== null) {
              outcome = {
                _tag: "WITHDRAWN",
                withdrawnAtMs: vouch.withdrawnAtMs,
              }
            } else {
              outcome = { _tag: "IN_GOOD_STANDING" }
            }

            return {
              vouchedPersonId: vouch.vouchedPersonId,
              vouchedAtMs: vouch.vouchedAtMs,
              withdrawnAtMs: vouch.withdrawnAtMs,
              outcome,
            }
          })

          yield* ctx.write(WikiPStates.VoucherRecordsByPersonId, voucherId, records)
        }
      }),
  })

  // ── 4. IndexProfileContexts, SummarizePlaceClimate, ResolveContextDimensions ──

  const IndexProfileContexts = defineTransformation({
    id: "IndexProfileContexts",
    inputDepots: [WikiDepots.ProfileContextRecorded],
    inputPStates: [],
    outputPStates: [WikiPStates.ProfileContextsById],
    run: (ctx) =>
      Effect.gen(function* () {
        for (const record of ctx.records(WikiDepots.ProfileContextRecorded)) {
          if (record.payload._tag === "ADDED") {
            yield* ctx.write(WikiPStates.ProfileContextsById, record.payload.profileContextId, {
              personId: record.payload.personId,
              label: record.payload.label,
              visibility: record.payload.visibility,
              dimensions: [...record.payload.dimensions],
            })
          } else {
            yield* ctx.remove(WikiPStates.ProfileContextsById, record.payload.profileContextId)
          }
        }
      }),
  })

  const SummarizePlaceClimate = defineTransformation({
    id: "SummarizePlaceClimate",
    inputDepots: [WikiDepots.PlaceClimateProfileComputed],
    inputPStates: [],
    outputPStates: [WikiPStates.ClimateProfilesByPlaceId],
    run: (ctx) =>
      Effect.gen(function* () {
        for (const record of ctx.records(WikiDepots.PlaceClimateProfileComputed)) {
          const existing = yield* ctx.read(
            WikiPStates.ClimateProfilesByPlaceId,
            record.payload.placeArticleId,
          )
          if (
            Option.isNone(existing) ||
            record.payload.computedAtMs >= existing.value.computedAtMs
          ) {
            yield* ctx.write(
              WikiPStates.ClimateProfilesByPlaceId,
              record.payload.placeArticleId,
              {
                dataset: record.payload.dataset,
                computedAtMs: record.payload.computedAtMs,
                annualMeanTemperatureC: record.payload.annualMeanTemperatureC,
                annualPrecipitationMm: record.payload.annualPrecipitationMm,
                rainfallPattern: record.payload.rainfallPattern,
                elevationBands: [...record.payload.elevationBands],
              },
            )
          }
        }
      }),
  })

  const ResolveContextDimensions = defineTransformation({
    id: "ResolveContextDimensions",
    inputDepots: [],
    inputPStates: [WikiPStates.ProfileContextsById, WikiPStates.ClimateProfilesByPlaceId],
    outputPStates: [WikiPStates.ContextDimensionsById],
    run: (ctx) =>
      Effect.gen(function* () {
        const contexts = yield* ctx.readAll(WikiPStates.ProfileContextsById)
        const climates = yield* ctx.readAll(WikiPStates.ClimateProfilesByPlaceId)
        const existingDims = yield* ctx.readAll(WikiPStates.ContextDimensionsById)

        for (const contextId of existingDims.keys()) {
          if (!contexts.has(contextId)) {
            yield* ctx.remove(WikiPStates.ContextDimensionsById, contextId)
          }
        }

        for (const [contextId, profileContext] of contexts) {
          const resolved: ResolvedDimension[] = []
          for (const dim of profileContext.dimensions) {
            if (dim._tag === "PRODUCTION") {
              resolved.push({ _tag: "PRODUCTION", kind: dim.kind })
            } else {
              resolved.push({
                _tag: "LOCATION",
                placeArticleId: dim.placeArticleId,
                ancestorPlaceArticleIds: [...dim.ancestorPlaceArticleIds],
              })

              const placeClimate = climates.get(dim.placeArticleId)
              const elevationMeters = dim.elevation?.meters
              const matchedBand =
                placeClimate !== undefined && elevationMeters !== undefined
                  ? placeClimate.elevationBands.find(
                      (band) =>
                        elevationMeters >= band.minimumMeters &&
                        elevationMeters < band.maximumMeters,
                    )
                  : undefined

              if (dim.elevation !== null) {
                resolved.push({
                  _tag: "ELEVATION",
                  source: dim.elevation._tag,
                  meters: dim.elevation.meters,
                  band:
                    matchedBand !== undefined
                      ? {
                          minimumMeters: matchedBand.minimumMeters,
                          maximumMeters: matchedBand.maximumMeters,
                        }
                      : null,
                })
              }

              if (placeClimate !== undefined) {
                const climateSource = matchedBand ?? placeClimate
                resolved.push({
                  _tag: "CLIMATE",
                  source: placeClimate.dataset,
                  annualMeanTemperatureC: climateSource.annualMeanTemperatureC,
                  annualPrecipitationMm: climateSource.annualPrecipitationMm,
                  rainfallPattern: climateSource.rainfallPattern,
                })
              }
            }
          }
          yield* ctx.write(WikiPStates.ContextDimensionsById, contextId, resolved)
        }
      }),
  })

  // ── 5. SelectWikidataId (Exclusive Ownership + Conflict Handover + Outbox Trigger) ──

  const SelectWikidataId = defineTransformation({
    id: "SelectWikidataId",
    inputDepots: [WikiDepots.WikidataIdClaim, WikiDepots.ClaimEvaluated],
    inputPStates: [WikiPStates.StandingByPersonId, WikiPStates.ClaimVisibilityById],
    outputPStates: [
      WikiPStates.ArticlesByWikidataId,
      WikiPStates.WikidataIdConflicts,
      WikiPStates._WikidataIdClaims,
    ],
    triggers: [FetchWikidataEntity],
    run: (ctx) =>
      Effect.gen(function* () {
        let maxOffset = 0
        for (const record of ctx.records(WikiDepots.WikidataIdClaim)) {
          maxOffset = Math.max(maxOffset, record.offset)
          yield* ctx.write(WikiPStates._WikidataIdClaims, record.payload.claimId, {
            claimId: record.payload.claimId,
            articleId: record.payload.articleId,
            wikidataId: record.payload.wikidataId,
            authorId: record.payload.provenance.personId,
            claimedAtMs: record.payload.claimedAtMs,
            claimedOffset: record.offset,
            evaluationStatus: "PENDING",
            evaluationId: null,
            evaluatedOffset: null,
          })
        }

        for (const record of ctx.records(WikiDepots.ClaimEvaluated)) {
          maxOffset = Math.max(maxOffset, record.offset)
          const existing = yield* ctx.read(WikiPStates._WikidataIdClaims, record.payload.claimId)
          if (Option.isSome(existing)) {
            yield* ctx.write(WikiPStates._WikidataIdClaims, record.payload.claimId, {
              ...existing.value,
              evaluationStatus: record.payload.status,
              evaluationId: record.payload.evaluationId,
              evaluatedOffset: record.offset,
            })
          }
        }

        const allClaims = yield* ctx.readAll(WikiPStates._WikidataIdClaims)
        const standings = yield* ctx.readAll(WikiPStates.StandingByPersonId)
        const visibilities = yield* ctx.readAll(WikiPStates.ClaimVisibilityById)
        const prevSelected = yield* ctx.readAll(WikiPStates.ArticlesByWikidataId)
        const prevConflicts = yield* ctx.readAll(WikiPStates.WikidataIdConflicts)

        // Filter eligible claims: author VOUCHED, not REJECTED, not hidden in ClaimVisibilityById.
        const eligible: (typeof WikidataClaimState.Type)[] = []
        for (const claim of allClaims.values()) {
          if (claim.evaluationStatus === "REJECTED") continue
          if (standings.get(claim.authorId)?._tag !== "VOUCHED") continue
          const vis = visibilities.get(`claim:${claim.claimId}`)
          if (
            vis !== undefined &&
            (vis._tag === "HIDDEN_BY_OPEN_REPORT" || vis._tag === "HIDDEN_BY_VERDICT")
          ) {
            continue
          }
          eligible.push(claim)
        }

        const priorityOrder = (
          left: typeof WikidataClaimState.Type,
          right: typeof WikidataClaimState.Type,
        ) => {
          const leftRank = left.evaluationStatus === "APPROVED" ? 0 : 1
          const rightRank = right.evaluationStatus === "APPROVED" ? 0 : 1
          if (leftRank !== rightRank) return leftRank - rightRank
          const leftOrd = left.evaluatedOffset ?? left.claimedOffset
          const rightOrd = right.evaluatedOffset ?? right.claimedOffset
          return leftOrd - rightOrd
        }

        // Step A: For each article, choose its best eligible claim.
        const bestByArticle = new Map<ArticleId, typeof WikidataClaimState.Type>()
        const sortedEligible = [...eligible].sort(priorityOrder)
        for (const claim of sortedEligible) {
          if (!bestByArticle.has(claim.articleId)) {
            bestByArticle.set(claim.articleId, claim)
          }
        }

        // Step B: Group article winners by wikidataId for exclusive ownership!
        const candidatesByWikidataId = new Map<WikidataId, (typeof WikidataClaimState.Type)[]>()
        for (const claim of bestByArticle.values()) {
          const list = candidatesByWikidataId.get(claim.wikidataId) ?? []
          list.push(claim)
          candidatesByWikidataId.set(claim.wikidataId, list)
        }

        const nextSelected = new Map<WikidataId, SelectedWikidataArticle>()
        const nextConflicts = new Map<WikidataId, WikidataIdConflict>()

        for (const [wikidataId, candidates] of candidatesByWikidataId) {
          candidates.sort(priorityOrder)
          const winner = candidates[0]
          if (winner === undefined) continue
          const selected: SelectedWikidataArticle = {
            articleId: winner.articleId,
            provenance: {
              kind: "CLAIM",
              claimId: winner.claimId,
              evaluationId: winner.evaluationId,
              status: winner.evaluationStatus === "APPROVED" ? "APPROVED" : "PENDING",
            },
          }
          nextSelected.set(wikidataId, selected)

          if (candidates.length > 1) {
            const competing = candidates.slice(1)
            nextConflicts.set(wikidataId, {
              selected: { articleId: winner.articleId, claimId: winner.claimId },
              conflicting: competing.map((c) => ({
                articleId: c.articleId,
                claimId: c.claimId,
              })),
              sinceMs: Math.min(...competing.map((c) => c.claimedAtMs)),
            })
          }
        }

        // Apply diffs and emit FetchWikidataEntity trigger when a selection is new or changed.
        for (const oldKey of prevSelected.keys()) {
          if (!nextSelected.has(oldKey)) {
            yield* ctx.remove(WikiPStates.ArticlesByWikidataId, oldKey)
          }
        }
        for (const [wikidataId, selected] of nextSelected) {
          const prev = prevSelected.get(wikidataId)
          const changed =
            prev === undefined ||
            prev.articleId !== selected.articleId ||
            prev.provenance.claimId !== selected.provenance.claimId ||
            prev.provenance.evaluationId !== selected.provenance.evaluationId ||
            prev.provenance.status !== selected.provenance.status
          if (changed) {
            yield* ctx.write(WikiPStates.ArticlesByWikidataId, wikidataId, selected)
            if (prev === undefined || prev.articleId !== selected.articleId) {
              yield* ctx.emitTrigger(FetchWikidataEntity, {
                idempotencyKey: `wikidata:${selected.articleId}:${wikidataId}:${selected.provenance.claimId}`,
                sourceOffset: maxOffset,
                payload: {
                  articleId: selected.articleId,
                  wikidataId,
                  provenance: selected.provenance,
                },
              })
            }
          }
        }

        for (const oldConflict of prevConflicts.keys()) {
          if (!nextConflicts.has(oldConflict)) {
            yield* ctx.remove(WikiPStates.WikidataIdConflicts, oldConflict)
          }
        }
        for (const [wikidataId, conflict] of nextConflicts) {
          yield* ctx.write(WikiPStates.WikidataIdConflicts, wikidataId, conflict)
        }
      }),
  })

  // ── 6. SelectGbifTaxonId (Approved > Unambiguous Wikidata > Pending + Conflict Handover) ──

  const SelectGbifTaxonId = defineTransformation({
    id: "SelectGbifTaxonId",
    inputDepots: [
      WikiDepots.GbifTaxonIdClaim,
      WikiDepots.ClaimEvaluated,
      WikiDepots.WikidataRecordReceived,
    ],
    inputPStates: [
      WikiPStates.StandingByPersonId,
      WikiPStates.ClaimVisibilityById,
      WikiPStates.ArticlesByWikidataId,
    ],
    outputPStates: [
      WikiPStates.ArticlesByGbifTaxonId,
      WikiPStates.GbifTaxonIdConflicts,
      WikiPStates._GbifIdClaims,
      WikiPStates._WikidataGbifLinks,
    ],
    triggers: [FetchGbifTaxonData],
    run: (ctx) =>
      Effect.gen(function* () {
        let maxOffset = 0
        for (const record of ctx.records(WikiDepots.GbifTaxonIdClaim)) {
          maxOffset = Math.max(maxOffset, record.offset)
          yield* ctx.write(WikiPStates._GbifIdClaims, record.payload.claimId, {
            claimId: record.payload.claimId,
            articleId: record.payload.articleId,
            taxonId: record.payload.taxonId,
            checklistKey: record.payload.checklistKey ?? DEFAULT_GBIF_CHECKLIST_KEY,
            authorId: record.payload.provenance.personId,
            claimedAtMs: record.payload.claimedAtMs,
            claimedOffset: record.offset,
            evaluationStatus: "PENDING",
            evaluationId: null,
            evaluatedOffset: null,
          })
        }

        for (const record of ctx.records(WikiDepots.ClaimEvaluated)) {
          maxOffset = Math.max(maxOffset, record.offset)
          const existing = yield* ctx.read(WikiPStates._GbifIdClaims, record.payload.claimId)
          if (Option.isSome(existing)) {
            yield* ctx.write(WikiPStates._GbifIdClaims, record.payload.claimId, {
              ...existing.value,
              evaluationStatus: record.payload.status,
              evaluationId: record.payload.evaluationId,
              evaluatedOffset: record.offset,
            })
          }
        }

        for (const record of ctx.records(WikiDepots.WikidataRecordReceived)) {
          maxOffset = Math.max(maxOffset, record.offset)
          const articleId = record.payload.wikidataSelection.articleId
          if (record.payload.gbifTaxonIds.length === 1) {
            const taxonId = record.payload.gbifTaxonIds[0]
            if (taxonId !== undefined) {
              yield* ctx.write(WikiPStates._WikidataGbifLinks, articleId, {
                articleId,
                wikidataId: record.payload.wikidataSelection.wikidataId,
                observationId: record.payload.observationId,
                taxonId,
                checklistKey: DEFAULT_GBIF_CHECKLIST_KEY,
                receivedAtMs: record.payload.fetchedAtMs,
                receivedOffset: record.offset,
              })
            }
          } else {
            // Ambiguous (0 or >1) GBIF IDs from Wikidata are not auto-selected.
            yield* ctx.remove(WikiPStates._WikidataGbifLinks, articleId)
          }
        }

        const allClaims = yield* ctx.readAll(WikiPStates._GbifIdClaims)
        const allWikidataLinks = yield* ctx.readAll(WikiPStates._WikidataGbifLinks)
        const selectedWikidata = yield* ctx.readAll(WikiPStates.ArticlesByWikidataId)
        const standings = yield* ctx.readAll(WikiPStates.StandingByPersonId)
        const visibilities = yield* ctx.readAll(WikiPStates.ClaimVisibilityById)
        const prevSelected = yield* ctx.readAll(WikiPStates.ArticlesByGbifTaxonId)
        const prevConflicts = yield* ctx.readAll(WikiPStates.GbifTaxonIdConflicts)

        type Candidate = {
          readonly articleId: ArticleId
          readonly taxonId: GbifTaxonId
          readonly checklistKey: GbifChecklistKey
          readonly rank: number // 0 = APPROVED claim, 1 = WIKIDATA, 2 = PENDING claim
          readonly order: number
          readonly sinceMs: number
          readonly provenance: SelectedGbifArticle["provenance"]
          readonly triggerKey: string
        }

        const candidates: Candidate[] = []

        for (const claim of allClaims.values()) {
          if (claim.evaluationStatus === "REJECTED") continue
          if (standings.get(claim.authorId)?._tag !== "VOUCHED") continue
          const vis = visibilities.get(`claim:${claim.claimId}`)
          if (
            vis !== undefined &&
            (vis._tag === "HIDDEN_BY_OPEN_REPORT" || vis._tag === "HIDDEN_BY_VERDICT")
          ) {
            continue
          }
          const isApproved = claim.evaluationStatus === "APPROVED"
          candidates.push({
            articleId: claim.articleId,
            taxonId: claim.taxonId,
            checklistKey: claim.checklistKey,
            rank: isApproved ? 0 : 2,
            order: claim.evaluatedOffset ?? claim.claimedOffset,
            sinceMs: claim.claimedAtMs,
            provenance: {
              kind: "CLAIM",
              claimId: claim.claimId,
              evaluationId: claim.evaluationId,
              status: isApproved ? "APPROVED" : "PENDING",
            },
            triggerKey: claim.claimId,
          })
        }

        for (const link of allWikidataLinks.values()) {
          const currentWd = selectedWikidata.get(link.wikidataId)
          if (currentWd === undefined || currentWd.articleId !== link.articleId) continue
          candidates.push({
            articleId: link.articleId,
            taxonId: link.taxonId,
            checklistKey: link.checklistKey,
            rank: 1,
            order: link.receivedOffset,
            sinceMs: link.receivedAtMs,
            provenance: {
              kind: "WIKIDATA",
              wikidataId: link.wikidataId,
              observationId: link.observationId,
            },
            triggerKey: link.observationId,
          })
        }

        const cmp = (left: Candidate, right: Candidate) =>
          left.rank !== right.rank ? left.rank - right.rank : left.order - right.order

        candidates.sort(cmp)
        const bestByArticle = new Map<ArticleId, Candidate>()
        for (const candidate of candidates) {
          if (!bestByArticle.has(candidate.articleId)) {
            bestByArticle.set(candidate.articleId, candidate)
          }
        }

        const byTaxon = new Map<GbifTaxonId, Candidate[]>()
        for (const candidate of bestByArticle.values()) {
          const list = byTaxon.get(candidate.taxonId) ?? []
          list.push(candidate)
          byTaxon.set(candidate.taxonId, list)
        }

        const nextSelected = new Map<GbifTaxonId, SelectedGbifArticle>()
        const nextConflicts = new Map<GbifTaxonId, GbifTaxonIdConflict>()
        const winnerTriggerKey = new Map<GbifTaxonId, string>()

        for (const [taxonId, list] of byTaxon) {
          list.sort(cmp)
          const winner = list[0]
          if (winner === undefined) continue
          nextSelected.set(taxonId, {
            articleId: winner.articleId,
            provenance: winner.provenance,
            checklistKey: winner.checklistKey,
          })
          winnerTriggerKey.set(taxonId, winner.triggerKey)

          if (list.length > 1) {
            const competing = list.slice(1)
            nextConflicts.set(taxonId, {
              selected: { articleId: winner.articleId, provenance: winner.provenance },
              conflicting: competing.map((c) => ({
                articleId: c.articleId,
                provenance: c.provenance,
              })),
              sinceMs: Math.min(...competing.map((c) => c.sinceMs)),
            })
          }
        }

        for (const oldTaxon of prevSelected.keys()) {
          if (!nextSelected.has(oldTaxon)) {
            yield* ctx.remove(WikiPStates.ArticlesByGbifTaxonId, oldTaxon)
          }
        }
        for (const [taxonId, selected] of nextSelected) {
          const prev = prevSelected.get(taxonId)
          const changed =
            prev === undefined ||
            prev.articleId !== selected.articleId ||
            prev.checklistKey !== selected.checklistKey
          yield* ctx.write(WikiPStates.ArticlesByGbifTaxonId, taxonId, selected)
          if (changed) {
            yield* ctx.emitTrigger(FetchGbifTaxonData, {
              idempotencyKey: `gbif:${selected.articleId}:${taxonId}:${selected.checklistKey}:${winnerTriggerKey.get(taxonId) ?? "sel"}`,
              sourceOffset: maxOffset,
              payload: {
                articleId: selected.articleId,
                taxonId,
                checklistKey: selected.checklistKey,
                provenance: selected.provenance,
              },
            })
          }
        }

        for (const oldConflict of prevConflicts.keys()) {
          if (!nextConflicts.has(oldConflict)) {
            yield* ctx.remove(WikiPStates.GbifTaxonIdConflicts, oldConflict)
          }
        }
        for (const [taxonId, conflict] of nextConflicts) {
          yield* ctx.write(WikiPStates.GbifTaxonIdConflicts, taxonId, conflict)
        }
      }),
  })

  // ── 7. IndexGbifObservation & ProjectGbifTaxonomy ──

  const IndexGbifObservation = defineTransformation({
    id: "IndexGbifObservation",
    inputDepots: [WikiDepots.GbifTaxonMetadataReceived],
    inputPStates: [],
    outputPStates: [WikiPStates.GbifObservationsById],
    run: (ctx) =>
      Effect.gen(function* () {
        for (const record of ctx.records(WikiDepots.GbifTaxonMetadataReceived)) {
          yield* ctx.write(
            WikiPStates.GbifObservationsById,
            record.payload.observationId,
            record.payload,
          )
        }
      }),
  })

  const ProjectGbifTaxonomy = defineTransformation({
    id: "ProjectGbifTaxonomy",
    inputDepots: [],
    inputPStates: [WikiPStates.ArticlesByGbifTaxonId, WikiPStates.GbifObservationsById],
    outputPStates: [WikiPStates.GbifTaxonomyByArticleId],
    run: (ctx) =>
      Effect.gen(function* () {
        const selectedByTaxon = yield* ctx.readAll(WikiPStates.ArticlesByGbifTaxonId)
        const observations = yield* ctx.readAll(WikiPStates.GbifObservationsById)
        const existingTaxonomies = yield* ctx.readAll(WikiPStates.GbifTaxonomyByArticleId)

        // Invert selectedByTaxon -> articleId -> { taxonId, checklistKey }.
        const activeSelectionByArticle = new Map<
          ArticleId,
          { readonly taxonId: GbifTaxonId; readonly checklistKey: GbifChecklistKey }
        >()
        for (const [taxonId, sel] of selectedByTaxon) {
          activeSelectionByArticle.set(sel.articleId, {
            taxonId,
            checklistKey: sel.checklistKey,
          })
        }

        const latestMatchingByArticle = new Map<ArticleId, GbifTaxonMetadataReceivedEvent>()
        for (const obs of observations.values()) {
          const active = activeSelectionByArticle.get(obs.taxonSelection.articleId)
          if (
            active === undefined ||
            active.taxonId !== obs.taxonSelection.taxonId ||
            active.checklistKey !== obs.taxonSelection.checklistKey
          ) {
            continue
          }
          const prev = latestMatchingByArticle.get(obs.taxonSelection.articleId)
          if (prev === undefined || obs.fetchedAtMs >= prev.fetchedAtMs) {
            latestMatchingByArticle.set(obs.taxonSelection.articleId, obs)
          }
        }

        for (const articleId of existingTaxonomies.keys()) {
          if (!latestMatchingByArticle.has(articleId)) {
            yield* ctx.remove(WikiPStates.GbifTaxonomyByArticleId, articleId)
          }
        }
        for (const [articleId, obs] of latestMatchingByArticle) {
          yield* ctx.write(WikiPStates.GbifTaxonomyByArticleId, articleId, {
            observationId: obs.observationId,
            scientificName: obs.scientificName,
            taxonRank: obs.taxonRank,
            classification: [...obs.classification],
          })
        }
      }),
  })

  // ── 8. ConsolidateArticleNames (Reverse-Indexed by Author & Target) ──

  const ConsolidateArticleNames = defineTransformation({
    id: "ConsolidateArticleNames",
    inputDepots: [WikiDepots.ArticleNameClaim, WikiDepots.WikidataRecordReceived],
    inputPStates: [
      WikiPStates.StandingByPersonId,
      WikiPStates.ClaimVisibilityById,
      WikiPStates.ArticlesByWikidataId,
      WikiPStates.ArticlesByGbifTaxonId,
      WikiPStates.GbifObservationsById,
    ],
    outputPStates: [
      WikiPStates.NamesByArticleId,
      WikiPStates._NameClaimsByArticle,
      WikiPStates._NameArticlesByAuthor,
      WikiPStates._NameArticlesByTarget,
    ],
    run: (ctx) =>
      Effect.gen(function* () {
        const affectedArticles = new Set<ArticleId>()

        for (const record of ctx.records(WikiDepots.ArticleNameClaim)) {
          const claim = record.payload
          affectedArticles.add(claim.articleId)
          const bucket = Option.getOrElse(
            yield* ctx.read(WikiPStates._NameClaimsByArticle, claim.articleId),
            () => ({ claims: [], wikidataLabels: null }),
          )
          const nextClaims = [
            ...bucket.claims.filter((existing) => existing.claimId !== claim.claimId),
            claim,
          ]
          yield* ctx.write(WikiPStates._NameClaimsByArticle, claim.articleId, {
            ...bucket,
            claims: nextClaims,
          })

          if (
            claim.provenance._tag === "CONTRIBUTOR" ||
            claim.provenance._tag === "INFERENCE"
          ) {
            const byAuthor = Option.getOrElse(
              yield* ctx.read(WikiPStates._NameArticlesByAuthor, claim.provenance.personId),
              () => [],
            )
            yield* ctx.write(
              WikiPStates._NameArticlesByAuthor,
              claim.provenance.personId,
              addUnique(byAuthor, claim.articleId),
            )
          }

          const targetKey =
            claim.provenance._tag === "EXTERNAL_PROVIDER"
              ? `obs:${claim.provenance.valueKey}`
              : `claim:${claim.claimId}`
          const byTarget = Option.getOrElse(
            yield* ctx.read(WikiPStates._NameArticlesByTarget, targetKey),
            () => [],
          )
          yield* ctx.write(
            WikiPStates._NameArticlesByTarget,
            targetKey,
            addUnique(byTarget, claim.articleId),
          )
        }

        for (const record of ctx.records(WikiDepots.WikidataRecordReceived)) {
          const articleId = record.payload.wikidataSelection.articleId
          affectedArticles.add(articleId)
          const bucket = Option.getOrElse(
            yield* ctx.read(WikiPStates._NameClaimsByArticle, articleId),
            () => ({ claims: [], wikidataLabels: null }),
          )
          yield* ctx.write(WikiPStates._NameClaimsByArticle, articleId, {
            ...bucket,
            wikidataLabels: {
              observationId: record.payload.observationId,
              wikidataId: record.payload.wikidataSelection.wikidataId,
              labels: record.payload.labels,
            },
          })
        }

        // Propagate standing changes via reverse index!
        for (const personId of ctx.changedKeys(WikiPStates.StandingByPersonId)) {
          const articles = Option.getOrElse(
            yield* ctx.read(WikiPStates._NameArticlesByAuthor, personId),
            () => [],
          )
          for (const articleId of articles) affectedArticles.add(articleId)
        }

        // Propagate visibility changes via reverse index!
        for (const targetKey of ctx.changedKeys(WikiPStates.ClaimVisibilityById)) {
          const articles = Option.getOrElse(
            yield* ctx.read(WikiPStates._NameArticlesByTarget, targetKey),
            () => [],
          )
          for (const articleId of articles) affectedArticles.add(articleId)
        }

        // Also react to GBIF observation or external ID selection changes.
        if (
          ctx.changedKeys(WikiPStates.ArticlesByWikidataId).size > 0 ||
          ctx.changedKeys(WikiPStates.ArticlesByGbifTaxonId).size > 0 ||
          ctx.changedKeys(WikiPStates.GbifObservationsById).size > 0
        ) {
          const allBuckets = yield* ctx.readAll(WikiPStates._NameClaimsByArticle)
          for (const articleId of allBuckets.keys()) affectedArticles.add(articleId)
          const allGbifSel = yield* ctx.readAll(WikiPStates.ArticlesByGbifTaxonId)
          for (const sel of allGbifSel.values()) affectedArticles.add(sel.articleId)
        }

        if (affectedArticles.size === 0) return

        const selectedWikidata = yield* ctx.readAll(WikiPStates.ArticlesByWikidataId)
        const selectedGbif = yield* ctx.readAll(WikiPStates.ArticlesByGbifTaxonId)
        const gbifObs = yield* ctx.readAll(WikiPStates.GbifObservationsById)

        for (const articleId of affectedArticles) {
          const bucket = Option.getOrElse(
            yield* ctx.read(WikiPStates._NameClaimsByArticle, articleId),
            () => ({ claims: [], wikidataLabels: null }),
          )

          const grouped: Record<
            SupportedLanguage,
            Map<string, { value: string; sources: ArticleNamesMap[SupportedLanguage][number]["sources"][number][] }>
          > = {
            pt: new Map(),
            en: new Map(),
            es: new Map(),
          }

          const addName = (
            lang: SupportedLanguage,
            value: string,
            source: ArticleNamesMap[SupportedLanguage][number]["sources"][number],
          ) => {
            const norm = value.trim().toLowerCase()
            if (norm === "") return
            const bucketMap = grouped[lang]
            const existing = bucketMap.get(norm)
            if (existing === undefined) {
              bucketMap.set(norm, { value: value.trim(), sources: [source] })
            } else {
              existing.sources.push(source)
            }
          }

          for (const claim of bucket.claims) {
            if (
              claim.provenance._tag === "CONTRIBUTOR" ||
              claim.provenance._tag === "INFERENCE"
            ) {
              const standing = yield* ctx.read(
                WikiPStates.StandingByPersonId,
                claim.provenance.personId,
              )
              if (Option.isNone(standing) || standing.value._tag !== "VOUCHED") continue
            }
            const targetKey =
              claim.provenance._tag === "EXTERNAL_PROVIDER"
                ? `obs:${claim.provenance.valueKey}`
                : `claim:${claim.claimId}`
            const visibility = yield* ctx.read(WikiPStates.ClaimVisibilityById, targetKey)
            if (isHiddenVisibility(visibility)) continue

            addName(claim.language, claim.value, {
              _tag: "ContributorClaim",
              claimId: claim.claimId,
            })
          }

          // Include Wikidata labels if the article still selects that Wikidata ID.
          if (bucket.wikidataLabels !== null) {
            const currentWd = selectedWikidata.get(bucket.wikidataLabels.wikidataId)
            if (currentWd !== undefined && currentWd.articleId === articleId) {
              for (const lang of ["pt", "en", "es"] as const) {
                const label = bucket.wikidataLabels.labels[lang]
                if (label !== undefined && label.trim() !== "") {
                  addName(lang, label, {
                    _tag: "WikidataObservation",
                    observationId: bucket.wikidataLabels.observationId,
                  })
                }
              }
            }
          }

          // Include GBIF vernacular names for matching supported languages.
          for (const [taxonId, sel] of selectedGbif) {
            if (sel.articleId !== articleId) continue
            let latestObs: GbifTaxonMetadataReceivedEvent | undefined
            for (const obs of gbifObs.values()) {
              if (
                obs.taxonSelection.articleId === articleId &&
                obs.taxonSelection.taxonId === taxonId &&
                (latestObs === undefined || obs.fetchedAtMs >= latestObs.fetchedAtMs)
              ) {
                latestObs = obs
              }
            }
            if (latestObs !== undefined) {
              for (const vn of latestObs.vernacularNames) {
                const lang = vn.language.toLowerCase()
                if (lang === "pt" || lang === "en" || lang === "es") {
                  addName(lang, vn.vernacularName, {
                    _tag: "GbifObservation",
                    observationId: latestObs.observationId,
                  })
                }
              }
            }
          }

          const result: ArticleNamesMap = {
            pt: [...grouped.pt.values()],
            en: [...grouped.en.values()],
            es: [...grouped.es.values()],
          }
          const hasAny = result.pt.length > 0 || result.en.length > 0 || result.es.length > 0
          if (hasAny) {
            yield* ctx.write(WikiPStates.NamesByArticleId, articleId, result)
          } else {
            yield* ctx.remove(WikiPStates.NamesByArticleId, articleId)
          }
        }
      }),
  })

  // ── 9. SummarizeArticleHeights (Reverse-Indexed + Cultivar Inheritance + Lossless Evidence) ──

  const SummarizeArticleHeights = defineTransformation({
    id: "SummarizeArticleHeights",
    inputDepots: [WikiDepots.HeightClaim],
    inputPStates: [
      WikiPStates.StandingByPersonId,
      WikiPStates.ClaimVisibilityById,
      WikiPStates.ContextDimensionsById,
    ],
    outputPStates: [
      WikiPStates.HeightSummariesByArticleId,
      WikiPStates._HeightClaimsByArticle,
      WikiPStates._HeightArticlesByAuthor,
      WikiPStates._HeightArticlesByTarget,
      WikiPStates._CultivarChildrenByParent,
    ],
    run: (ctx) =>
      Effect.gen(function* () {
        const affectedArticles = new Set<ArticleId>()

        for (const record of ctx.records(WikiDepots.HeightClaim)) {
          const claim = record.payload
          affectedArticles.add(claim.articleId)

          const existing = Option.getOrElse(
            yield* ctx.read(WikiPStates._HeightClaimsByArticle, claim.articleId),
            () => ({ cultivarParentArticleId: null, claims: [] }),
          )
          const parentArticleId =
            claim.cultivarParentArticleId !== undefined
              ? claim.cultivarParentArticleId
              : existing.cultivarParentArticleId

          const nextClaims = [
            ...existing.claims.filter((item) => item.claimId !== claim.claimId),
            claim,
          ]
          yield* ctx.write(WikiPStates._HeightClaimsByArticle, claim.articleId, {
            cultivarParentArticleId: parentArticleId,
            claims: nextClaims,
          })

          if (parentArticleId !== null) {
            const children = Option.getOrElse(
              yield* ctx.read(WikiPStates._CultivarChildrenByParent, parentArticleId),
              () => [],
            )
            yield* ctx.write(
              WikiPStates._CultivarChildrenByParent,
              parentArticleId,
              addUnique(children, claim.articleId),
            )
          }

          if (
            claim.provenance._tag === "CONTRIBUTOR" ||
            claim.provenance._tag === "INFERENCE"
          ) {
            const byAuthor = Option.getOrElse(
              yield* ctx.read(WikiPStates._HeightArticlesByAuthor, claim.provenance.personId),
              () => [],
            )
            yield* ctx.write(
              WikiPStates._HeightArticlesByAuthor,
              claim.provenance.personId,
              addUnique(byAuthor, claim.articleId),
            )
          }

          const targetKey =
            claim.provenance._tag === "EXTERNAL_PROVIDER"
              ? `obs:${claim.provenance.valueKey}`
              : `claim:${claim.claimId}`
          const byTarget = Option.getOrElse(
            yield* ctx.read(WikiPStates._HeightArticlesByTarget, targetKey),
            () => [],
          )
          yield* ctx.write(
            WikiPStates._HeightArticlesByTarget,
            targetKey,
            addUnique(byTarget, claim.articleId),
          )
        }

        // O(affected) fan-out when a person's standing changes (vouched / withdrawn / revoked / blocked / unblocked)!
        for (const personId of ctx.changedKeys(WikiPStates.StandingByPersonId)) {
          const articles = Option.getOrElse(
            yield* ctx.read(WikiPStates._HeightArticlesByAuthor, personId),
            () => [],
          )
          for (const articleId of articles) affectedArticles.add(articleId)
        }

        // O(affected) fan-out when a claim or external valueKey's visibility changes!
        for (const targetKey of ctx.changedKeys(WikiPStates.ClaimVisibilityById)) {
          const articles = Option.getOrElse(
            yield* ctx.read(WikiPStates._HeightArticlesByTarget, targetKey),
            () => [],
          )
          for (const articleId of articles) affectedArticles.add(articleId)
        }

        // Include cultivar children of any affected parent article, and always
        // recompute parents before children so batch order never affects parentRange.
        const cultivarChildrenToUpdate = new Set<ArticleId>()
        for (const articleId of affectedArticles) {
          const children = Option.getOrElse(
            yield* ctx.read(WikiPStates._CultivarChildrenByParent, articleId),
            () => [],
          )
          for (const childId of children) {
            cultivarChildrenToUpdate.add(childId)
          }
        }
        const parentsFirst: ArticleId[] = [...affectedArticles].filter(
          (id) => !cultivarChildrenToUpdate.has(id),
        )
        const childrenAfter: ArticleId[] = [...cultivarChildrenToUpdate]

        const recomputeArticle = (articleId: ArticleId) =>
          Effect.gen(function* () {
            const bucketOpt = yield* ctx.read(WikiPStates._HeightClaimsByArticle, articleId)
            if (Option.isNone(bucketOpt)) {
              yield* ctx.remove(WikiPStates.HeightSummariesByArticleId, articleId)
              return
            }
            const bucket = bucketOpt.value
            const contributions: HeightSummary["sources"][number][] = []

            for (const claim of bucket.claims) {
              if (
                claim.provenance._tag === "CONTRIBUTOR" ||
                claim.provenance._tag === "INFERENCE"
              ) {
                const standing = yield* ctx.read(
                  WikiPStates.StandingByPersonId,
                  claim.provenance.personId,
                )
                if (Option.isNone(standing) || standing.value._tag !== "VOUCHED") continue
              }

              const targetKey =
                claim.provenance._tag === "EXTERNAL_PROVIDER"
                  ? `obs:${claim.provenance.valueKey}`
                  : `claim:${claim.claimId}`
              const visibility = yield* ctx.read(WikiPStates.ClaimVisibilityById, targetKey)
              if (isHiddenVisibility(visibility)) continue

              contributions.push({
                claimId: claim.claimId,
                source:
                  claim.provenance._tag === "EXTERNAL_PROVIDER"
                    ? {
                        _tag: "ExternalObservation",
                        observationId: claim.provenance.observationId,
                        provider: claim.provenance.provider,
                      }
                    : {
                        _tag: "ContributorClaim",
                        claimId: claim.claimId,
                        personId: claim.provenance.personId,
                      },
                minimumCm: claim.minimumCm,
                maximumCm: claim.maximumCm,
                context: claim.context,
                warningNote: warningNoteOf(visibility),
              })
            }

            let parentRange: HeightSummary["parentRange"] = null
            if (bucket.cultivarParentArticleId !== null) {
              const parentSummary = yield* ctx.read(
                WikiPStates.HeightSummariesByArticleId,
                bucket.cultivarParentArticleId,
              )
              if (Option.isSome(parentSummary)) {
                parentRange = {
                  parentArticleId: bucket.cultivarParentArticleId,
                  minimumCm: parentSummary.value.minimumCm,
                  maximumCm: parentSummary.value.maximumCm,
                }
              }
            }

            if (contributions.length === 0) {
              yield* ctx.remove(WikiPStates.HeightSummariesByArticleId, articleId)
              return
            }

            const mins = contributions
              .map((c) => c.minimumCm)
              .filter((v): v is number => v !== null)
            const maxs = contributions
              .map((c) => c.maximumCm)
              .filter((v): v is number => v !== null)

            yield* ctx.write(WikiPStates.HeightSummariesByArticleId, articleId, {
              minimumCm: mins.length > 0 ? Math.min(...mins) : null,
              maximumCm: maxs.length > 0 ? Math.max(...maxs) : null,
              sources: contributions,
              parentRange,
            })
          })

        for (const articleId of parentsFirst) {
          yield* recomputeArticle(articleId)
        }
        for (const childId of childrenAfter) {
          yield* recomputeArticle(childId)
        }
      }),
  })

  // ── 10. BuildModerationQueue ──

  const BuildModerationQueue = defineTransformation({
    id: "BuildModerationQueue",
    inputDepots: [WikiDepots.ExternalFetchFailed],
    inputPStates: [
      WikiPStates.WikidataIdConflicts,
      WikiPStates.GbifTaxonIdConflicts,
      WikiPStates.ClaimVisibilityById,
      WikiPStates.ArticlesByWikidataId,
      WikiPStates.ArticlesByGbifTaxonId,
      WikiPStates.ReportOutcomesByPersonId,
      WikiPStates.OpenPersonReportsByPersonId,
      WikiPStates.VoucherRecordsByPersonId,
      WikiPStates.VouchesByVoucherId,
      WikiPStates.StandingByPersonId,
    ],
    outputPStates: [WikiPStates.ModerationQueue, WikiPStates._FailedExternalFetches],
    run: (ctx) =>
      Effect.gen(function* () {
        for (const record of ctx.records(WikiDepots.ExternalFetchFailed)) {
          const targetKey =
            record.payload.target._tag === "WIKIDATA"
              ? `wd:${record.payload.target.wikidataId}`
              : `gbif:${record.payload.target.taxonId}:${record.payload.target.checklistKey}`
          yield* ctx.write(WikiPStates._FailedExternalFetches, targetKey, {
            articleId: record.payload.articleId,
            targetKind: record.payload.target._tag,
            targetId:
              record.payload.target._tag === "WIKIDATA"
                ? record.payload.target.wikidataId
                : record.payload.target.taxonId,
            checklistKey:
              record.payload.target._tag === "GBIF" ? record.payload.target.checklistKey : null,
            errorKind: record.payload.error._tag,
            failedAtMs: record.payload.failedAtMs,
          })
        }

        const items: ModerationQueueItem[] = []

        const wdConflicts = yield* ctx.readAll(WikiPStates.WikidataIdConflicts)
        for (const [wikidataId, conflict] of wdConflicts) {
          items.push({ _tag: "WIKIDATA_ID_CONFLICT", wikidataId, sinceMs: conflict.sinceMs })
        }

        const gbifConflicts = yield* ctx.readAll(WikiPStates.GbifTaxonIdConflicts)
        for (const [taxonId, conflict] of gbifConflicts) {
          items.push({ _tag: "GBIF_TAXON_ID_CONFLICT", taxonId, sinceMs: conflict.sinceMs })
        }

        const visibilities = yield* ctx.readAll(WikiPStates.ClaimVisibilityById)
        for (const [targetKey, vis] of visibilities) {
          if (vis.openReports.length === 0) continue
          const reasons = [...new Set(vis.openReports.map((r) => r.reason))]
          const hasConductReason = reasons.some(isConductReason)
          const sinceMs = Math.min(...vis.openReports.map((r) => r.reportedAtMs))
          items.push({
            _tag: "CLAIM_REPORTS",
            targetKey,
            hasConductReason,
            reasons,
            sinceMs,
          })
        }

        const selectedWd = yield* ctx.readAll(WikiPStates.ArticlesByWikidataId)
        const selectedGbif = yield* ctx.readAll(WikiPStates.ArticlesByGbifTaxonId)
        const failedFetches = yield* ctx.readAll(WikiPStates._FailedExternalFetches)
        for (const [targetKey, failed] of failedFetches) {
          const stillSelected =
            failed.targetKind === "WIKIDATA"
              ? selectedWd.get(failed.targetId)?.articleId === failed.articleId
              : selectedGbif.get(failed.targetId)?.articleId === failed.articleId
          if (stillSelected) {
            items.push({
              _tag: "EXTERNAL_FETCH_FAILED",
              articleId: failed.articleId,
              targetKey,
              errorKind: failed.errorKind,
              sinceMs: failed.failedAtMs,
            })
          }
        }

        const openPersonReports = yield* ctx.readAll(WikiPStates.OpenPersonReportsByPersonId)
        for (const [personId, reports] of openPersonReports) {
          if (reports.length === 0) continue
          const reasons = [...new Set(reports.map((r) => r.reason))]
          const priority =
            reasons.includes("AUTOMATED") || reasons.includes("IMPERSONATION") ? "HIGH" : "NORMAL"
          const sinceMs = Math.min(...reports.map((r) => r.reportedAtMs))
          items.push({ _tag: "PERSON_REPORTS", personId, reasons, priority, sinceMs })
        }

        const standings = yield* ctx.readAll(WikiPStates.StandingByPersonId)
        const reportOutcomes = yield* ctx.readAll(WikiPStates.ReportOutcomesByPersonId)
        for (const [personId, outcome] of reportOutcomes) {
          if (
            outcome.upheldConductVerdicts.length >= 2 &&
            standings.get(personId)?._tag !== "BLOCKED"
          ) {
            items.push({
              _tag: "REPEATED_CONDUCT_VERDICTS",
              personId,
              verdictCount: outcome.upheldConductVerdicts.length,
              sinceMs: Math.min(...outcome.upheldConductVerdicts.map((v) => v.settledAtMs)),
            })
          }
        }

        const vouchesByVoucher = yield* ctx.readAll(WikiPStates.VouchesByVoucherId)
        for (const [voucherId, vouches] of vouchesByVoucher) {
          const voucherStanding = standings.get(voucherId)
          if (voucherStanding?._tag !== "BLOCKED") continue
          for (const vouch of vouches) {
            if (vouch.withdrawnAtMs !== null) continue
            if (standings.get(vouch.vouchedPersonId)?._tag === "VOUCHED") {
              items.push({
                _tag: "BLOCKED_VOUCHER_VOUCHEE_REVIEW",
                voucherId,
                vouchedPersonId: vouch.vouchedPersonId,
                sinceMs: voucherStanding.decidedAtMs,
              })
            }
          }
        }

        // Priority: conduct claim reports & high-priority person reports first, then oldest first.
        const priorityOf = (item: ModerationQueueItem): number => {
          if (item._tag === "CLAIM_REPORTS" && item.hasConductReason) return 0
          if (item._tag === "PERSON_REPORTS" && item.priority === "HIGH") return 1
          return 2
        }
        items.sort((left, right) => {
          const pDiff = priorityOf(left) - priorityOf(right)
          if (pDiff !== 0) return pDiff
          return left.sinceMs - right.sinceMs
        })

        yield* ctx.write(WikiPStates.ModerationQueue, "global", items)
      }),
  })

  // ── 11. AssembleArticleDocument ──

  const AssembleArticleDocument = defineTransformation({
    id: "AssembleArticleDocument",
    inputDepots: [],
    inputPStates: [
      WikiPStates.NamesByArticleId,
      WikiPStates.ArticlesByWikidataId,
      WikiPStates.WikidataIdConflicts,
      WikiPStates.ArticlesByGbifTaxonId,
      WikiPStates.GbifTaxonIdConflicts,
      WikiPStates.GbifTaxonomyByArticleId,
      WikiPStates.HeightSummariesByArticleId,
    ],
    outputPStates: [WikiPStates.ArticleDocument],
    run: (ctx) =>
      Effect.gen(function* () {
        const namesAll = yield* ctx.readAll(WikiPStates.NamesByArticleId)
        const selectedWdAll = yield* ctx.readAll(WikiPStates.ArticlesByWikidataId)
        const wdConflictsAll = yield* ctx.readAll(WikiPStates.WikidataIdConflicts)
        const selectedGbifAll = yield* ctx.readAll(WikiPStates.ArticlesByGbifTaxonId)
        const gbifConflictsAll = yield* ctx.readAll(WikiPStates.GbifTaxonIdConflicts)
        const taxonomyAll = yield* ctx.readAll(WikiPStates.GbifTaxonomyByArticleId)
        const heightAll = yield* ctx.readAll(WikiPStates.HeightSummariesByArticleId)
        const existingDocs = yield* ctx.readAll(WikiPStates.ArticleDocument)

        const allArticleIds = new Set<ArticleId>([
          ...namesAll.keys(),
          ...taxonomyAll.keys(),
          ...heightAll.keys(),
          ...existingDocs.keys(),
        ])
        const wdByArticle = new Map<ArticleId, WikidataId>()
        for (const [wdId, sel] of selectedWdAll) {
          wdByArticle.set(sel.articleId, wdId)
          allArticleIds.add(sel.articleId)
        }
        const gbifByArticle = new Map<ArticleId, GbifTaxonId>()
        for (const [taxonId, sel] of selectedGbifAll) {
          gbifByArticle.set(sel.articleId, taxonId)
          allArticleIds.add(sel.articleId)
        }

        const conflictedArticles = new Set<ArticleId>()
        for (const conflict of wdConflictsAll.values()) {
          conflictedArticles.add(conflict.selected.articleId)
          allArticleIds.add(conflict.selected.articleId)
          for (const c of conflict.conflicting) {
            conflictedArticles.add(c.articleId)
            allArticleIds.add(c.articleId)
          }
        }
        for (const conflict of gbifConflictsAll.values()) {
          conflictedArticles.add(conflict.selected.articleId)
          allArticleIds.add(conflict.selected.articleId)
          for (const c of conflict.conflicting) {
            conflictedArticles.add(c.articleId)
            allArticleIds.add(c.articleId)
          }
        }

        for (const articleId of allArticleIds) {
          const names = namesAll.get(articleId) ?? { pt: [], en: [], es: [] }
          const selectedWikidataId = wdByArticle.get(articleId) ?? null
          const selectedGbifTaxonId = gbifByArticle.get(articleId) ?? null
          const taxonomy = taxonomyAll.get(articleId) ?? null
          const height = heightAll.get(articleId) ?? null
          const hasIdConflictWarning = conflictedArticles.has(articleId)

          const isEmpty =
            names.pt.length === 0 &&
            names.en.length === 0 &&
            names.es.length === 0 &&
            selectedWikidataId === null &&
            selectedGbifTaxonId === null &&
            taxonomy === null &&
            height === null &&
            !hasIdConflictWarning

          if (isEmpty) {
            yield* ctx.remove(WikiPStates.ArticleDocument, articleId)
          } else {
            yield* ctx.write(WikiPStates.ArticleDocument, articleId, {
              articleId,
              names,
              selectedWikidataId,
              selectedGbifTaxonId,
              hasIdConflictWarning,
              taxonomy,
              height,
            })
          }
        }
      }),
  })

  // ── Assemble & Validate the Complete Single-Node Rama Module ──

  const moduleEffect = defineRamaModule({
    name: "gororobas-wiki-projections",
    depots: Object.values(WikiDepots),
    pstates: Object.values(WikiPStates),
    transformations: [
      ResolvePersonStanding,
      ResolveClaimVisibility,
      SummarizeVoucherRecords,
      IndexProfileContexts,
      SummarizePlaceClimate,
      ResolveContextDimensions,
      SelectWikidataId,
      SelectGbifTaxonId,
      IndexGbifObservation,
      ProjectGbifTaxonomy,
      ConsolidateArticleNames,
      SummarizeArticleHeights,
      BuildModerationQueue,
      AssembleArticleDocument,
    ],
    triggers: [FetchWikidataEntity, FetchGbifTaxonData],
    guardedCommands: [VouchForPerson],
  })

  return {
    moduleEffect,
    triggers: { FetchWikidataEntity, FetchGbifTaxonData },
    commands: { VouchForPerson },
  }
}

// ─── Query Topologies (Read-Only Compositions over Committed PStates) ─────────

export function makeWikiQueries(runtime: RamaRuntime) {
  return {
    getStanding: (personId: PersonId, minOffset?: number) =>
      runtime
        .read(
          WikiPStates.StandingByPersonId,
          personId,
          minOffset === undefined ? undefined : { minOffset },
        )
        .pipe(
          Effect.map((opt) =>
            Option.getOrElse(opt, (): PersonStanding => ({ _tag: "UNVOUCHED" })),
          ),
        ),

    getArticleDocument: (articleId: ArticleId, minOffset?: number) =>
      runtime.read(
        WikiPStates.ArticleDocument,
        articleId,
        minOffset === undefined ? undefined : { minOffset },
      ),

    getArticleHeight: (articleId: ArticleId, minOffset?: number) =>
      runtime.read(
        WikiPStates.HeightSummariesByArticleId,
        articleId,
        minOffset === undefined ? undefined : { minOffset },
      ),

    /**
     * Read-time affinity query topology: fetches HeightSummariesByArticleId and
     * ContextDimensionsById, then ranks height observations against the reader's
     * profile context without ever mutating or storing affinity.
     */
    getArticleHeightsForReader: (input: {
      readonly articleId: ArticleId
      readonly readerProfileContextId?: ProfileContextId
      readonly minOffset?: number
    }) =>
      Effect.gen(function* () {
        const readOpts =
          input.minOffset === undefined ? undefined : { minOffset: input.minOffset }
        const summaryOpt = yield* runtime.read(
          WikiPStates.HeightSummariesByArticleId,
          input.articleId,
          readOpts,
        )
        if (Option.isNone(summaryOpt)) return Option.none()

        const allContextDims = yield* runtime.readAll(WikiPStates.ContextDimensionsById)
        const readerDims =
          input.readerProfileContextId !== undefined
            ? (allContextDims.get(input.readerProfileContextId) ?? [])
            : []

        const rankedContributions = rankHeightsByReaderAffinity(
          summaryOpt.value.sources,
          readerDims,
          allContextDims,
        )

        return Option.some({
          summary: summaryOpt.value,
          rankedContributions,
        })
      }),

    getModerationQueue: (minOffset?: number) =>
      runtime
        .read(
          WikiPStates.ModerationQueue,
          "global",
          minOffset === undefined ? undefined : { minOffset },
        )
        .pipe(Effect.map((opt) => Option.getOrElse(opt, () => []))),
  }
}
