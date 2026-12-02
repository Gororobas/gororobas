import { DateTime, Schema } from "effect"

import {
  defineKeyValuePState,
  defineSubindexedPState,
  defineTablePState,
} from "../rama/index.js"
import {
  ArticleDocumentValue,
  ArticleId,
  ArticleNameClaimEvent,
  ArticleNamesMap,
  ClaimId,
  ClaimReportReason,
  ClaimVisibilityState,
  EvaluationId,
  GbifChecklistKey,
  GbifTaxonId,
  GbifTaxonIdConflict,
  GbifTaxonMetadataReceivedEvent,
  GbifTaxonomySummary,
  HeightClaimEvent,
  HeightSummary,
  ModerationQueueItem,
  ObservationId,
  OpenPersonReportEntry,
  PersonId,
  PersonReportId,
  PersonReportOutcomes,
  PersonReportedEvent,
  PersonStanding,
  PlaceArticleId,
  PlaceClimateSummary,
  ProfileContextId,
  ProfileContextValue,
  ReportId,
  ResolvedContextDimensions,
  SelectedGbifArticle,
  SelectedWikidataArticle,
  TargetKey,
  UtcTimestamp,
  VoucherHistoryEntry,
  VoucherRecordEntry,
  WikidataId,
  WikidataIdConflict,
} from "./schemas.js"

// ─── Internal Evidence & Index Value Schemas ──────────────────────────────────

export const PersonStandingTimeline = Schema.Struct({
  bootstrapVouched: Schema.Boolean,
  vouches: Schema.Array(
    Schema.Struct({
      vouchKey: Schema.NonEmptyString,
      voucherId: PersonId,
      reason: Schema.NonEmptyString,
      vouchedAt: UtcTimestamp,
      withdrawnAt: Schema.NullOr(UtcTimestamp),
      offset: Schema.Int,
    }),
  ),
  decisions: Schema.Array(
    Schema.Struct({
      decision: Schema.Literals(["BLOCK", "UNBLOCK", "REVOKE_VOUCHES", "KEEP"]),
      reason: Schema.NonEmptyString,
      decidedByPersonId: PersonId,
      decidedAt: UtcTimestamp,
      offset: Schema.Int,
    }),
  ),
  reports: Schema.Array(
    Schema.Struct({
      reportId: PersonReportId,
      reason: Schema.Literals(["AUTOMATED", "IMPERSONATION", "SPAM", "ABUSIVE"]),
      provenance: PersonReportedEvent.fields.provenance,
      reportedAt: UtcTimestamp,
      settled: Schema.Boolean,
    }),
  ),
})
export type PersonStandingTimeline = typeof PersonStandingTimeline.Type

export const ClaimReportHistory = Schema.Struct({
  reports: Schema.Array(
    Schema.Struct({
      reportId: ReportId,
      articleId: ArticleId,
      reason: ClaimReportReason,
      reporterId: PersonId,
      reportedAt: UtcTimestamp,
      offset: Schema.Int,
    }),
  ),
  verdicts: Schema.Array(
    Schema.Struct({
      reportIds: Schema.Array(ReportId),
      verdict: Schema.Literals(["CENSOR", "KEEP", "KEEP_WITH_WARNING"]),
      note: Schema.NullOr(Schema.NonEmptyString),
      authorIds: Schema.Array(PersonId),
      settledByPersonId: PersonId,
      settledAt: UtcTimestamp,
      offset: Schema.Int,
    }),
  ),
})
export type ClaimReportHistory = typeof ClaimReportHistory.Type

export const WikidataClaimState = Schema.Struct({
  claimId: ClaimId,
  articleId: ArticleId,
  wikidataId: WikidataId,
  authorId: PersonId,
  claimedAt: UtcTimestamp,
  claimedOffset: Schema.Int,
  evaluationStatus: Schema.Literals(["PENDING", "APPROVED", "REJECTED"]),
  evaluationId: Schema.NullOr(EvaluationId),
  evaluatedOffset: Schema.NullOr(Schema.Int),
})
export type WikidataClaimState = typeof WikidataClaimState.Type

export const GbifClaimState = Schema.Struct({
  claimId: ClaimId,
  articleId: ArticleId,
  taxonId: GbifTaxonId,
  checklistKey: GbifChecklistKey,
  authorId: PersonId,
  claimedAt: UtcTimestamp,
  claimedOffset: Schema.Int,
  evaluationStatus: Schema.Literals(["PENDING", "APPROVED", "REJECTED"]),
  evaluationId: Schema.NullOr(EvaluationId),
  evaluatedOffset: Schema.NullOr(Schema.Int),
})
export type GbifClaimState = typeof GbifClaimState.Type

export const WikidataGbifLinkState = Schema.Struct({
  articleId: ArticleId,
  wikidataId: WikidataId,
  observationId: ObservationId,
  taxonId: GbifTaxonId,
  checklistKey: GbifChecklistKey,
  receivedAt: UtcTimestamp,
  receivedOffset: Schema.Int,
})
export type WikidataGbifLinkState = typeof WikidataGbifLinkState.Type

export const FailedExternalFetchRecord = Schema.Struct({
  articleId: ArticleId,
  targetKind: Schema.Literals(["WIKIDATA", "GBIF"]),
  targetId: Schema.NonEmptyString,
  checklistKey: Schema.NullOr(GbifChecklistKey),
  errorKind: Schema.Literals(["NOT_FOUND", "REDIRECTED"]),
  failedAt: UtcTimestamp,
})
export type FailedExternalFetchRecord = typeof FailedExternalFetchRecord.Type

export const WikidataArticleLabels = Schema.Struct({
  observationId: ObservationId,
  wikidataId: WikidataId,
  labels: Schema.Record(Schema.NonEmptyString, Schema.NonEmptyString),
})
export type WikidataArticleLabels = typeof WikidataArticleLabels.Type

export const MarkerSchema = Schema.Literal(true)

const moderationPriorityOf = (item: ModerationQueueItem): number => {
  if (item._tag === "CLAIM_REPORTS" && item.hasConductReason) return 0
  if (item._tag === "PERSON_REPORTS" && item.priority === "HIGH") return 1
  return 2
}

const moderationSearchTextOf = (item: ModerationQueueItem): string => {
  switch (item._tag) {
    case "WIKIDATA_ID_CONFLICT":
      return `wikidata conflict ${item.wikidataId}`
    case "GBIF_TAXON_ID_CONFLICT":
      return `gbif conflict ${item.taxonId}`
    case "CLAIM_REPORTS":
      return `claim report ${item.targetKey} ${item.reasons.join(" ")}`
    case "EXTERNAL_FETCH_FAILED":
      return `fetch failed ${item.articleId} ${item.targetKey} ${item.errorKind}`
    case "PERSON_REPORTS":
      return `person report ${item.personId} ${item.reasons.join(" ")}`
    case "REPEATED_CONDUCT_VERDICTS":
      return `repeated conduct ${item.personId}`
    case "BLOCKED_VOUCHER_VOUCHEE_REVIEW":
      return `blocked voucher ${item.voucherId} ${item.vouchedPersonId}`
  }
}

// ─── Hybrid PStates (KV + Subindexed B-Tree + Structured SQL Table) ───────────

export const WikiPStates = {
  // ── 1. Person standing & trust graph ──
  StandingByPersonId: defineKeyValuePState("StandingByPersonId", {
    keySchema: PersonId,
    valueSchema: PersonStanding,
    description: "Current standing (UNVOUCHED / VOUCHED / BLOCKED) per person.",
  }),
  VouchesByVoucherId: defineSubindexedPState("VouchesByVoucherId", {
    partitionKeySchema: PersonId,
    subKeySchema: Schema.NonEmptyString,
    valueSchema: VoucherHistoryEntry,
    description: "Subindexed vouches granted by each voucher (O(log N) upsert per vouch).",
  }),
  VouchersByVouchee: defineSubindexedPState("VouchersByVouchee", {
    partitionKeySchema: PersonId,
    subKeySchema: PersonId,
    valueSchema: MarkerSchema,
    visibility: "internal",
    description: "Reverse index: vouchedPersonId -> voucherId for O(affected) voucher-record updates.",
  }),
  OpenPersonReportsByPersonId: defineKeyValuePState("OpenPersonReportsByPersonId", {
    keySchema: PersonId,
    valueSchema: Schema.Array(OpenPersonReportEntry),
  }),
  PersonStandingTimeline: defineKeyValuePState("PersonStandingTimeline", {
    keySchema: PersonId,
    valueSchema: PersonStandingTimeline,
    visibility: "internal",
  }),

  // ── 2. Claim visibility & report outcomes ──
  ClaimVisibilityById: defineKeyValuePState("ClaimVisibilityById", {
    keySchema: TargetKey,
    valueSchema: ClaimVisibilityState,
  }),
  ReportOutcomesByPersonId: defineKeyValuePState("ReportOutcomesByPersonId", {
    keySchema: PersonId,
    valueSchema: PersonReportOutcomes,
  }),
  ClaimReportHistory: defineKeyValuePState("ClaimReportHistory", {
    keySchema: TargetKey,
    valueSchema: ClaimReportHistory,
    visibility: "internal",
  }),
  TargetsByReporter: defineSubindexedPState("TargetsByReporter", {
    partitionKeySchema: PersonId,
    subKeySchema: TargetKey,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  TargetsByAuthor: defineSubindexedPState("TargetsByAuthor", {
    partitionKeySchema: PersonId,
    subKeySchema: TargetKey,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),

  // ── 3. Voucher accountability (Pure View) ──
  VoucherRecordsByPersonId: defineKeyValuePState("VoucherRecordsByPersonId", {
    keySchema: PersonId,
    valueSchema: Schema.Array(VoucherRecordEntry),
  }),

  // ── 4. Contexts & climate ──
  ProfileContextsById: defineKeyValuePState("ProfileContextsById", {
    keySchema: ProfileContextId,
    valueSchema: ProfileContextValue,
  }),
  ContextsByPlace: defineSubindexedPState("ContextsByPlace", {
    partitionKeySchema: PlaceArticleId,
    subKeySchema: ProfileContextId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  ClimateProfilesByPlaceId: defineKeyValuePState("ClimateProfilesByPlaceId", {
    keySchema: PlaceArticleId,
    valueSchema: PlaceClimateSummary,
  }),
  ContextDimensionsById: defineKeyValuePState("ContextDimensionsById", {
    keySchema: ProfileContextId,
    valueSchema: ResolvedContextDimensions,
    description: "Resolved climate/elevation/location dimensions with owner & visibility metadata.",
  }),

  // ── 5. External ID selections, conflicts & O(affected) reverse indexes ──
  ArticlesByWikidataId: defineKeyValuePState("ArticlesByWikidataId", {
    keySchema: WikidataId,
    valueSchema: SelectedWikidataArticle,
  }),
  WikidataIdConflicts: defineKeyValuePState("WikidataIdConflicts", {
    keySchema: WikidataId,
    valueSchema: WikidataIdConflict,
  }),
  SelectedWikidataByArticle: defineKeyValuePState("SelectedWikidataByArticle", {
    keySchema: ArticleId,
    valueSchema: WikidataId,
    visibility: "internal",
  }),
  WikidataConflictsByArticle: defineSubindexedPState("WikidataConflictsByArticle", {
    partitionKeySchema: ArticleId,
    subKeySchema: WikidataId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  WikidataClaimById: defineKeyValuePState("WikidataClaimById", {
    keySchema: ClaimId,
    valueSchema: WikidataClaimState,
    visibility: "internal",
  }),
  WikidataClaimsByArticle: defineSubindexedPState("WikidataClaimsByArticle", {
    partitionKeySchema: ArticleId,
    subKeySchema: ClaimId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  WikidataClaimsByWikidataId: defineSubindexedPState("WikidataClaimsByWikidataId", {
    partitionKeySchema: WikidataId,
    subKeySchema: ClaimId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  WikidataClaimsByAuthor: defineSubindexedPState("WikidataClaimsByAuthor", {
    partitionKeySchema: PersonId,
    subKeySchema: ClaimId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),

  ArticlesByGbifTaxonId: defineKeyValuePState("ArticlesByGbifTaxonId", {
    keySchema: GbifTaxonId,
    valueSchema: SelectedGbifArticle,
  }),
  GbifTaxonIdConflicts: defineKeyValuePState("GbifTaxonIdConflicts", {
    keySchema: GbifTaxonId,
    valueSchema: GbifTaxonIdConflict,
  }),
  SelectedGbifByArticle: defineKeyValuePState("SelectedGbifByArticle", {
    keySchema: ArticleId,
    valueSchema: Schema.Struct({
      taxonId: GbifTaxonId,
      checklistKey: GbifChecklistKey,
    }),
    visibility: "internal",
  }),
  GbifConflictsByArticle: defineSubindexedPState("GbifConflictsByArticle", {
    partitionKeySchema: ArticleId,
    subKeySchema: GbifTaxonId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  GbifClaimById: defineKeyValuePState("GbifClaimById", {
    keySchema: ClaimId,
    valueSchema: GbifClaimState,
    visibility: "internal",
  }),
  GbifClaimsByArticle: defineSubindexedPState("GbifClaimsByArticle", {
    partitionKeySchema: ArticleId,
    subKeySchema: ClaimId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  GbifClaimsByTaxonId: defineSubindexedPState("GbifClaimsByTaxonId", {
    partitionKeySchema: GbifTaxonId,
    subKeySchema: ClaimId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  GbifClaimsByAuthor: defineSubindexedPState("GbifClaimsByAuthor", {
    partitionKeySchema: PersonId,
    subKeySchema: ClaimId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  WikidataGbifLinkByArticle: defineKeyValuePState("WikidataGbifLinkByArticle", {
    keySchema: ArticleId,
    valueSchema: WikidataGbifLinkState,
    visibility: "internal",
  }),
  WikidataGbifArticlesByTaxon: defineSubindexedPState("WikidataGbifArticlesByTaxon", {
    partitionKeySchema: GbifTaxonId,
    subKeySchema: ArticleId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  WikidataGbifArticlesByWikidata: defineSubindexedPState("WikidataGbifArticlesByWikidata", {
    partitionKeySchema: WikidataId,
    subKeySchema: ArticleId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),

  // ── 6. GBIF observations & taxonomy ──
  GbifObservationsById: defineKeyValuePState("GbifObservationsById", {
    keySchema: ObservationId,
    valueSchema: GbifTaxonMetadataReceivedEvent,
  }),
  GbifObservationsByArticle: defineSubindexedPState("GbifObservationsByArticle", {
    partitionKeySchema: ArticleId,
    subKeySchema: ObservationId,
    valueSchema: GbifTaxonMetadataReceivedEvent,
    visibility: "internal",
  }),
  GbifTaxonomyByArticleId: defineKeyValuePState("GbifTaxonomyByArticleId", {
    keySchema: ArticleId,
    valueSchema: GbifTaxonomySummary,
  }),

  // ── 7. Names (Subindexed B-Tree per article, author, and target) ──
  NamesByArticleId: defineKeyValuePState("NamesByArticleId", {
    keySchema: ArticleId,
    valueSchema: ArticleNamesMap,
  }),
  NameClaimsByArticle: defineSubindexedPState("NameClaimsByArticle", {
    partitionKeySchema: ArticleId,
    subKeySchema: ClaimId,
    valueSchema: ArticleNameClaimEvent,
    visibility: "internal",
  }),
  WikidataLabelsByArticle: defineKeyValuePState("WikidataLabelsByArticle", {
    keySchema: ArticleId,
    valueSchema: WikidataArticleLabels,
    visibility: "internal",
  }),
  NameArticlesByAuthor: defineSubindexedPState("NameArticlesByAuthor", {
    partitionKeySchema: PersonId,
    subKeySchema: ArticleId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  NameArticlesByTarget: defineSubindexedPState("NameArticlesByTarget", {
    partitionKeySchema: TargetKey,
    subKeySchema: ArticleId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),

  // ── 8. Heights (Subindexed B-Tree + cultivar inheritance) ──
  HeightSummariesByArticleId: defineKeyValuePState("HeightSummariesByArticleId", {
    keySchema: ArticleId,
    valueSchema: HeightSummary,
  }),
  HeightClaimsByArticle: defineSubindexedPState("HeightClaimsByArticle", {
    partitionKeySchema: ArticleId,
    subKeySchema: ClaimId,
    valueSchema: HeightClaimEvent,
    visibility: "internal",
  }),
  CultivarParentByArticle: defineKeyValuePState("CultivarParentByArticle", {
    keySchema: ArticleId,
    valueSchema: ArticleId,
    visibility: "internal",
  }),
  CultivarChildrenByParent: defineSubindexedPState("CultivarChildrenByParent", {
    partitionKeySchema: ArticleId,
    subKeySchema: ArticleId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  HeightArticlesByAuthor: defineSubindexedPState("HeightArticlesByAuthor", {
    partitionKeySchema: PersonId,
    subKeySchema: ArticleId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),
  HeightArticlesByTarget: defineSubindexedPState("HeightArticlesByTarget", {
    partitionKeySchema: TargetKey,
    subKeySchema: ArticleId,
    valueSchema: MarkerSchema,
    visibility: "internal",
  }),

  // ── 9. External fetch failures & Structured Indexed SQL ModerationQueue ──
  FailedExternalFetches: defineKeyValuePState("FailedExternalFetches", {
    keySchema: Schema.NonEmptyString,
    valueSchema: FailedExternalFetchRecord,
    visibility: "internal",
  }),
  ModerationQueue: defineTablePState("ModerationQueue", {
    tableName: "wiki_moderation_queue",
    keySchema: Schema.NonEmptyString,
    rowSchema: ModerationQueueItem,
    extractColumns: (item) => ({
      category: item._tag,
      priority: moderationPriorityOf(item),
      sortKey: DateTime.toEpochMillis(item.since),
      searchText: moderationSearchTextOf(item),
    }),
    description:
      "Structured indexed SQLite TablePState: priority-sorted, paginated, category-filterable moderation queue.",
  }),

  // ── 10. Final assembled article projection (Pure View) ──
  ArticleDocument: defineKeyValuePState("ArticleDocument", {
    keySchema: ArticleId,
    valueSchema: ArticleDocumentValue,
  }),
} as const
