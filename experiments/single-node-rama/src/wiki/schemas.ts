import { Schema } from "effect"

// ─── Primitives & Branded Identifiers ─────────────────────────────────────────

export const ArticleId = Schema.NonEmptyString
export type ArticleId = typeof ArticleId.Type

export const PlaceArticleId = Schema.NonEmptyString
export type PlaceArticleId = typeof PlaceArticleId.Type

export const PersonId = Schema.NonEmptyString
export type PersonId = typeof PersonId.Type

export const PublicationId = Schema.NonEmptyString
export type PublicationId = typeof PublicationId.Type

export const ClaimId = Schema.NonEmptyString
export type ClaimId = typeof ClaimId.Type

export const ObservationId = Schema.NonEmptyString
export type ObservationId = typeof ObservationId.Type

export const ObservationValueKey = Schema.NonEmptyString
export type ObservationValueKey = typeof ObservationValueKey.Type

export const ReportId = Schema.NonEmptyString
export type ReportId = typeof ReportId.Type

export const PersonReportId = Schema.NonEmptyString
export type PersonReportId = typeof PersonReportId.Type

export const EvaluationId = Schema.NonEmptyString
export type EvaluationId = typeof EvaluationId.Type

export const ProfileContextId = Schema.NonEmptyString
export type ProfileContextId = typeof ProfileContextId.Type

export const WikidataId = Schema.NonEmptyString
export type WikidataId = typeof WikidataId.Type

export const GbifTaxonId = Schema.NonEmptyString
export type GbifTaxonId = typeof GbifTaxonId.Type

export const GbifChecklistKey = Schema.NonEmptyString
export type GbifChecklistKey = typeof GbifChecklistKey.Type

export const DEFAULT_GBIF_CHECKLIST_KEY = "7ddf754f-d193-4cc9-b351-99906754a03b"

export const SupportedLanguage = Schema.Literals(["pt", "en", "es"])
export type SupportedLanguage = typeof SupportedLanguage.Type

export const InformationVisibility = Schema.Literals(["PUBLIC", "COMMUNITY", "PRIVATE"])
export type InformationVisibility = typeof InformationVisibility.Type

export const TimestampMs = Schema.Int
export type TimestampMs = typeof TimestampMs.Type

// ─── Provenance & Contexts ────────────────────────────────────────────────────

export const ClaimProvenance = Schema.TaggedUnion({
  CONTRIBUTOR: { personId: PersonId },
  INFERENCE: { personId: PersonId, publicationId: PublicationId },
  EXTERNAL_PROVIDER: {
    provider: Schema.NonEmptyString,
    observationId: ObservationId,
    /** Article-scoped stable value key so moderation persists across refreshes. */
    valueKey: ObservationValueKey,
  },
})
export type ClaimProvenance = typeof ClaimProvenance.Type

export const ContributorProvenance = Schema.TaggedStruct("CONTRIBUTOR", {
  personId: PersonId,
})
export type ContributorProvenance = typeof ContributorProvenance.Type

export const PersonReportProvenance = Schema.TaggedUnion({
  PERSON: { reporterId: PersonId },
  AUTOMATED_SIGNAL: {
    detector: Schema.NonEmptyString,
    detectorVersion: Schema.NonEmptyString,
    evidence: Schema.NonEmptyString,
  },
})
export type PersonReportProvenance = typeof PersonReportProvenance.Type

export const WikidataSelectionProvenance = Schema.Struct({
  kind: Schema.Literal("CLAIM"),
  claimId: ClaimId,
  evaluationId: Schema.NullOr(EvaluationId),
  status: Schema.Literals(["APPROVED", "PENDING"]),
})
export type WikidataSelectionProvenance = typeof WikidataSelectionProvenance.Type

export const GbifSelectionProvenance = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("CLAIM"),
    claimId: ClaimId,
    evaluationId: Schema.NullOr(EvaluationId),
    status: Schema.Literals(["APPROVED", "PENDING"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("WIKIDATA"),
    wikidataId: WikidataId,
    observationId: ObservationId,
  }),
])
export type GbifSelectionProvenance = typeof GbifSelectionProvenance.Type

export const ClaimContext = Schema.TaggedUnion({
  PLACE_ARTICLE: { placeArticleId: PlaceArticleId },
  PROFILE_CONTEXT: { profileContextId: ProfileContextId },
  TEXT: { text: Schema.NonEmptyString },
})
export type ClaimContext = typeof ClaimContext.Type

// ─── Report Reasons & Targets ─────────────────────────────────────────────────

export const ConductReportReason = Schema.Literals(["ABUSIVE", "SPAM", "FALSE", "DANGEROUS"])
export type ConductReportReason = typeof ConductReportReason.Type

export const QualityReportReason = Schema.Literals(["MISTAKEN", "OFF_TOPIC", "WRONG_ENTITY"])
export type QualityReportReason = typeof QualityReportReason.Type

export const ClaimReportReason = Schema.Literals([
  "ABUSIVE",
  "SPAM",
  "FALSE",
  "DANGEROUS",
  "MISTAKEN",
  "OFF_TOPIC",
  "WRONG_ENTITY",
])
export type ClaimReportReason = typeof ClaimReportReason.Type

export const isConductReason = (reason: ClaimReportReason): reason is ConductReportReason =>
  reason === "ABUSIVE" || reason === "SPAM" || reason === "FALSE" || reason === "DANGEROUS"

export const ClaimReportTarget = Schema.TaggedUnion({
  CLAIM: { claimId: ClaimId },
  OBSERVATION_VALUE: {
    observationId: ObservationId,
    property: Schema.NonEmptyString,
    valueKey: ObservationValueKey,
  },
})
export type ClaimReportTarget = typeof ClaimReportTarget.Type

export const targetKeyOf = (target: ClaimReportTarget): string =>
  target._tag === "CLAIM" ? `claim:${target.claimId}` : `obs:${target.valueKey}`

// ─── Depot Event Schemas ──────────────────────────────────────────────────────

export const PersonSignedUpEvent = Schema.Struct({
  personId: PersonId,
  signedUpAtMs: TimestampMs,
  /** Seeded/founding accounts start vouched so the trust graph has a root. */
  bootstrapVouched: Schema.optional(Schema.Boolean),
})
export type PersonSignedUpEvent = typeof PersonSignedUpEvent.Type

export const PersonVouchedEvent = Schema.Struct({
  voucherId: PersonId,
  vouchedPersonId: PersonId,
  reason: Schema.NonEmptyString,
  vouchedAtMs: TimestampMs,
})
export type PersonVouchedEvent = typeof PersonVouchedEvent.Type

export const VouchWithdrawnEvent = Schema.Struct({
  voucherId: PersonId,
  vouchedPersonId: PersonId,
  reason: Schema.NullOr(Schema.NonEmptyString),
  withdrawnAtMs: TimestampMs,
})
export type VouchWithdrawnEvent = typeof VouchWithdrawnEvent.Type

export const PersonReportReason = Schema.Literals([
  "AUTOMATED",
  "IMPERSONATION",
  "SPAM",
  "ABUSIVE",
])
export type PersonReportReason = typeof PersonReportReason.Type

export const PersonReportedEvent = Schema.Struct({
  reportId: PersonReportId,
  personId: PersonId,
  reason: PersonReportReason,
  note: Schema.NullOr(Schema.NonEmptyString),
  reportedAtMs: TimestampMs,
  provenance: PersonReportProvenance,
})
export type PersonReportedEvent = typeof PersonReportedEvent.Type

export const PersonStandingDecidedEvent = Schema.Struct({
  personId: PersonId,
  decision: Schema.Literals(["BLOCK", "UNBLOCK", "REVOKE_VOUCHES", "KEEP"]),
  settlesReportIds: Schema.Array(PersonReportId),
  reason: Schema.NonEmptyString,
  decidedByPersonId: PersonId,
  decidedAtMs: TimestampMs,
})
export type PersonStandingDecidedEvent = typeof PersonStandingDecidedEvent.Type

export const ClaimReportedEvent = Schema.Struct({
  reportId: ReportId,
  articleId: ArticleId,
  target: ClaimReportTarget,
  reason: ClaimReportReason,
  note: Schema.NullOr(Schema.NonEmptyString),
  reporterId: PersonId,
  reportedAtMs: TimestampMs,
})
export type ClaimReportedEvent = typeof ClaimReportedEvent.Type

export const ClaimReportSettledEvent = Schema.Struct({
  reportIds: Schema.Array(ReportId),
  target: ClaimReportTarget,
  verdict: Schema.Literals(["CENSOR", "KEEP", "KEEP_WITH_WARNING"]),
  note: Schema.NullOr(Schema.NonEmptyString),
  authorIds: Schema.Array(PersonId),
  settledByPersonId: PersonId,
  settledAtMs: TimestampMs,
})
export type ClaimReportSettledEvent = typeof ClaimReportSettledEvent.Type

export const ClaimEvaluatedEvent = Schema.Struct({
  evaluationId: EvaluationId,
  claimId: ClaimId,
  status: Schema.Literals(["APPROVED", "REJECTED"]),
  evaluatedByPersonId: PersonId,
  evaluatedAtMs: TimestampMs,
})
export type ClaimEvaluatedEvent = typeof ClaimEvaluatedEvent.Type

export const ArticleNameClaimEvent = Schema.Struct({
  claimId: ClaimId,
  articleId: ArticleId,
  value: Schema.NonEmptyString,
  language: SupportedLanguage,
  provenance: ClaimProvenance,
  context: Schema.NullOr(ClaimContext),
})
export type ArticleNameClaimEvent = typeof ArticleNameClaimEvent.Type

export const HeightClaimEvent = Schema.Struct({
  claimId: ClaimId,
  articleId: ArticleId,
  minimumCm: Schema.NullOr(Schema.Finite),
  maximumCm: Schema.NullOr(Schema.Finite),
  provenance: ClaimProvenance,
  context: Schema.NullOr(ClaimContext),
  /** Optional cultivar parent article so cultivar height displays parent range alongside. */
  cultivarParentArticleId: Schema.optional(Schema.NullOr(ArticleId)),
})
export type HeightClaimEvent = typeof HeightClaimEvent.Type

export const WikidataIdClaimEvent = Schema.Struct({
  claimId: ClaimId,
  articleId: ArticleId,
  wikidataId: WikidataId,
  provenance: ContributorProvenance,
  claimedAtMs: TimestampMs,
})
export type WikidataIdClaimEvent = typeof WikidataIdClaimEvent.Type

export const GbifTaxonIdClaimEvent = Schema.Struct({
  claimId: ClaimId,
  articleId: ArticleId,
  taxonId: GbifTaxonId,
  checklistKey: Schema.optional(GbifChecklistKey),
  provenance: ContributorProvenance,
  claimedAtMs: TimestampMs,
})
export type GbifTaxonIdClaimEvent = typeof GbifTaxonIdClaimEvent.Type

export const ProfileDimensionInput = Schema.TaggedUnion({
  LOCATION: {
    placeArticleId: PlaceArticleId,
    ancestorPlaceArticleIds: Schema.Array(PlaceArticleId),
    elevation: Schema.NullOr(
      Schema.TaggedUnion({
        MEASURED: { source: Schema.NonEmptyString, meters: Schema.Finite },
        DECLARED: { meters: Schema.Finite },
      }),
    ),
  },
  PRODUCTION: {
    kind: Schema.NonEmptyString,
  },
})
export type ProfileDimensionInput = typeof ProfileDimensionInput.Type

export const ProfileContextRecordedEvent = Schema.TaggedUnion({
  ADDED: {
    profileContextId: ProfileContextId,
    personId: PersonId,
    label: Schema.NullOr(Schema.NonEmptyString),
    visibility: InformationVisibility,
    dimensions: Schema.Array(ProfileDimensionInput),
  },
  DELETED: {
    profileContextId: ProfileContextId,
    personId: PersonId,
  },
})
export type ProfileContextRecordedEvent = typeof ProfileContextRecordedEvent.Type

export const ElevationBandClimate = Schema.Struct({
  minimumMeters: Schema.Finite,
  maximumMeters: Schema.Finite,
  annualMeanTemperatureC: Schema.Finite,
  annualPrecipitationMm: Schema.Finite,
  rainfallPattern: Schema.NonEmptyString,
})
export type ElevationBandClimate = typeof ElevationBandClimate.Type

export const PlaceClimateProfileComputedEvent = Schema.Struct({
  placeArticleId: PlaceArticleId,
  dataset: Schema.NonEmptyString,
  computedAtMs: TimestampMs,
  annualMeanTemperatureC: Schema.Finite,
  annualPrecipitationMm: Schema.Finite,
  rainfallPattern: Schema.NonEmptyString,
  elevationBands: Schema.Array(ElevationBandClimate),
})
export type PlaceClimateProfileComputedEvent = typeof PlaceClimateProfileComputedEvent.Type

export const WikidataRecordReceivedEvent = Schema.Struct({
  observationId: ObservationId,
  wikidataSelection: Schema.Struct({
    wikidataId: WikidataId,
    articleId: ArticleId,
    provenance: WikidataSelectionProvenance,
  }),
  fetchedAtMs: TimestampMs,
  lastrevid: Schema.Int,
  labels: Schema.Record(Schema.NonEmptyString, Schema.NonEmptyString),
  /** Unambiguous GBIF taxon ID extracted from Wikidata P846 if present. */
  gbifTaxonIds: Schema.Array(GbifTaxonId),
})
export type WikidataRecordReceivedEvent = typeof WikidataRecordReceivedEvent.Type

export const GbifTaxonMetadataReceivedEvent = Schema.Struct({
  observationId: ObservationId,
  taxonSelection: Schema.Struct({
    taxonId: GbifTaxonId,
    articleId: ArticleId,
    provenance: GbifSelectionProvenance,
    checklistKey: GbifChecklistKey,
  }),
  fetchedAtMs: TimestampMs,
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
})
export type GbifTaxonMetadataReceivedEvent = typeof GbifTaxonMetadataReceivedEvent.Type

export const ExternalFetchFailedEvent = Schema.Struct({
  target: Schema.TaggedUnion({
    WIKIDATA: { wikidataId: WikidataId },
    GBIF: { taxonId: GbifTaxonId, checklistKey: GbifChecklistKey },
  }),
  articleId: ArticleId,
  failedAtMs: TimestampMs,
  error: Schema.TaggedUnion({
    NOT_FOUND: {},
    REDIRECTED: { redirectedToWikidataId: WikidataId },
  }),
})
export type ExternalFetchFailedEvent = typeof ExternalFetchFailedEvent.Type

// ─── Public PState Value Schemas ──────────────────────────────────────────────

export const PersonStanding = Schema.TaggedUnion({
  UNVOUCHED: {},
  VOUCHED: {
    vouches: Schema.Array(
      Schema.Struct({
        voucherId: PersonId,
        reason: Schema.NonEmptyString,
        vouchedAtMs: TimestampMs,
      }),
    ),
  },
  BLOCKED: {
    reason: Schema.NonEmptyString,
    decidedByPersonId: PersonId,
    decidedAtMs: TimestampMs,
  },
})
export type PersonStanding = typeof PersonStanding.Type

export const VoucherHistoryEntry = Schema.Struct({
  vouchedPersonId: PersonId,
  vouchedAtMs: TimestampMs,
  withdrawnAtMs: Schema.NullOr(TimestampMs),
})
export type VoucherHistoryEntry = typeof VoucherHistoryEntry.Type

export const OpenPersonReportEntry = Schema.Struct({
  reportId: PersonReportId,
  reason: PersonReportReason,
  provenance: PersonReportProvenance,
  reportedAtMs: TimestampMs,
})
export type OpenPersonReportEntry = typeof OpenPersonReportEntry.Type

export const OpenClaimReportSummary = Schema.Struct({
  reportId: ReportId,
  reason: ClaimReportReason,
  reporterId: PersonId,
  reportedAtMs: TimestampMs,
})
export type OpenClaimReportSummary = typeof OpenClaimReportSummary.Type

export const ClaimVisibilityState = Schema.TaggedUnion({
  HIDDEN_BY_OPEN_REPORT: {
    openReports: Schema.Array(OpenClaimReportSummary),
  },
  HIDDEN_BY_VERDICT: {
    settledByReportIds: Schema.Array(ReportId),
    openReports: Schema.Array(OpenClaimReportSummary),
  },
  WARNED: {
    note: Schema.NonEmptyString,
    settledByReportIds: Schema.Array(ReportId),
    openReports: Schema.Array(OpenClaimReportSummary),
  },
  UNDER_REVIEW: {
    openReports: Schema.Array(OpenClaimReportSummary),
  },
})
export type ClaimVisibilityState = typeof ClaimVisibilityState.Type

export const PersonReportOutcomes = Schema.Struct({
  upheldConductVerdicts: Schema.Array(
    Schema.Struct({
      targetKey: Schema.NonEmptyString,
      reportIds: Schema.Array(ReportId),
      reasons: Schema.Array(ConductReportReason),
      settledAtMs: TimestampMs,
    }),
  ),
  reports: Schema.Struct({
    upheld: Schema.Int,
    kept: Schema.Int,
    open: Schema.Int,
  }),
})
export type PersonReportOutcomes = typeof PersonReportOutcomes.Type

export const VoucherRecordOutcome = Schema.TaggedUnion({
  IN_GOOD_STANDING: {},
  WITHDRAWN: { withdrawnAtMs: TimestampMs },
  BLOCKED: { reason: Schema.NonEmptyString, blockedAtMs: TimestampMs },
  REVOKED: { revokedAtMs: TimestampMs },
  UPHELD_CONDUCT_VERDICTS: { targetKeys: Schema.Array(Schema.NonEmptyString) },
})
export type VoucherRecordOutcome = typeof VoucherRecordOutcome.Type

export const VoucherRecordEntry = Schema.Struct({
  vouchedPersonId: PersonId,
  vouchedAtMs: TimestampMs,
  withdrawnAtMs: Schema.NullOr(TimestampMs),
  outcome: VoucherRecordOutcome,
})
export type VoucherRecordEntry = typeof VoucherRecordEntry.Type

export const ProfileContextValue = Schema.Struct({
  personId: PersonId,
  label: Schema.NullOr(Schema.NonEmptyString),
  visibility: InformationVisibility,
  dimensions: Schema.Array(ProfileDimensionInput),
})
export type ProfileContextValue = typeof ProfileContextValue.Type

export const PlaceClimateSummary = Schema.Struct({
  dataset: Schema.NonEmptyString,
  computedAtMs: TimestampMs,
  annualMeanTemperatureC: Schema.Finite,
  annualPrecipitationMm: Schema.Finite,
  rainfallPattern: Schema.NonEmptyString,
  elevationBands: Schema.Array(ElevationBandClimate),
})
export type PlaceClimateSummary = typeof PlaceClimateSummary.Type

export const ResolvedDimension = Schema.TaggedUnion({
  LOCATION: {
    placeArticleId: PlaceArticleId,
    ancestorPlaceArticleIds: Schema.Array(PlaceArticleId),
  },
  ELEVATION: {
    source: Schema.Literals(["MEASURED", "DECLARED"]),
    meters: Schema.Finite,
    band: Schema.NullOr(
      Schema.Struct({
        minimumMeters: Schema.Finite,
        maximumMeters: Schema.Finite,
      }),
    ),
  },
  CLIMATE: {
    source: Schema.NonEmptyString,
    annualMeanTemperatureC: Schema.Finite,
    annualPrecipitationMm: Schema.Finite,
    rainfallPattern: Schema.NonEmptyString,
  },
  PRODUCTION: {
    kind: Schema.NonEmptyString,
  },
})
export type ResolvedDimension = typeof ResolvedDimension.Type

export const SelectedWikidataArticle = Schema.Struct({
  articleId: ArticleId,
  provenance: WikidataSelectionProvenance,
})
export type SelectedWikidataArticle = typeof SelectedWikidataArticle.Type

export const WikidataIdConflict = Schema.Struct({
  selected: Schema.Struct({ articleId: ArticleId, claimId: ClaimId }),
  conflicting: Schema.Array(Schema.Struct({ articleId: ArticleId, claimId: ClaimId })),
  sinceMs: TimestampMs,
})
export type WikidataIdConflict = typeof WikidataIdConflict.Type

export const SelectedGbifArticle = Schema.Struct({
  articleId: ArticleId,
  provenance: GbifSelectionProvenance,
  checklistKey: GbifChecklistKey,
})
export type SelectedGbifArticle = typeof SelectedGbifArticle.Type

export const GbifTaxonIdConflict = Schema.Struct({
  selected: Schema.Struct({ articleId: ArticleId, provenance: GbifSelectionProvenance }),
  conflicting: Schema.Array(
    Schema.Struct({ articleId: ArticleId, provenance: GbifSelectionProvenance }),
  ),
  sinceMs: TimestampMs,
})
export type GbifTaxonIdConflict = typeof GbifTaxonIdConflict.Type

export const GbifTaxonomySummary = Schema.Struct({
  observationId: ObservationId,
  scientificName: Schema.NonEmptyString,
  taxonRank: Schema.NonEmptyString,
  classification: Schema.Array(
    Schema.Struct({
      taxonId: GbifTaxonId,
      scientificName: Schema.NonEmptyString,
      taxonRank: Schema.NonEmptyString,
    }),
  ),
})
export type GbifTaxonomySummary = typeof GbifTaxonomySummary.Type

export const NameSourceRef = Schema.TaggedUnion({
  ContributorClaim: { claimId: ClaimId },
  GbifObservation: { observationId: ObservationId },
  WikidataObservation: { observationId: ObservationId },
})
export type NameSourceRef = typeof NameSourceRef.Type

export const ConsolidatedNameEntry = Schema.Struct({
  value: Schema.NonEmptyString,
  sources: Schema.Array(NameSourceRef),
})
export type ConsolidatedNameEntry = typeof ConsolidatedNameEntry.Type

export const ArticleNamesMap = Schema.Record(SupportedLanguage, Schema.Array(ConsolidatedNameEntry))
export type ArticleNamesMap = typeof ArticleNamesMap.Type

export const HeightSourceContribution = Schema.Struct({
  claimId: ClaimId,
  source: Schema.TaggedUnion({
    ContributorClaim: { claimId: ClaimId, personId: PersonId },
    ExternalObservation: { observationId: ObservationId, provider: Schema.NonEmptyString },
  }),
  minimumCm: Schema.NullOr(Schema.Finite),
  maximumCm: Schema.NullOr(Schema.Finite),
  context: Schema.NullOr(ClaimContext),
  warningNote: Schema.NullOr(Schema.NonEmptyString),
})
export type HeightSourceContribution = typeof HeightSourceContribution.Type

export const HeightSummary = Schema.Struct({
  minimumCm: Schema.NullOr(Schema.Finite),
  maximumCm: Schema.NullOr(Schema.Finite),
  sources: Schema.Array(HeightSourceContribution),
  parentRange: Schema.NullOr(
    Schema.Struct({
      parentArticleId: ArticleId,
      minimumCm: Schema.NullOr(Schema.Finite),
      maximumCm: Schema.NullOr(Schema.Finite),
    }),
  ),
})
export type HeightSummary = typeof HeightSummary.Type

export const ModerationQueueItem = Schema.TaggedUnion({
  WIKIDATA_ID_CONFLICT: { wikidataId: WikidataId, sinceMs: TimestampMs },
  GBIF_TAXON_ID_CONFLICT: { taxonId: GbifTaxonId, sinceMs: TimestampMs },
  CLAIM_REPORTS: {
    targetKey: Schema.NonEmptyString,
    hasConductReason: Schema.Boolean,
    reasons: Schema.Array(ClaimReportReason),
    sinceMs: TimestampMs,
  },
  EXTERNAL_FETCH_FAILED: {
    articleId: ArticleId,
    targetKey: Schema.NonEmptyString,
    errorKind: Schema.Literals(["NOT_FOUND", "REDIRECTED"]),
    sinceMs: TimestampMs,
  },
  PERSON_REPORTS: {
    personId: PersonId,
    reasons: Schema.Array(PersonReportReason),
    priority: Schema.Literals(["HIGH", "NORMAL"]),
    sinceMs: TimestampMs,
  },
  REPEATED_CONDUCT_VERDICTS: {
    personId: PersonId,
    verdictCount: Schema.Int,
    sinceMs: TimestampMs,
  },
  BLOCKED_VOUCHER_VOUCHEE_REVIEW: {
    voucherId: PersonId,
    vouchedPersonId: PersonId,
    sinceMs: TimestampMs,
  },
})
export type ModerationQueueItem = typeof ModerationQueueItem.Type

export const ArticleDocumentValue = Schema.Struct({
  articleId: ArticleId,
  names: ArticleNamesMap,
  selectedWikidataId: Schema.NullOr(WikidataId),
  selectedGbifTaxonId: Schema.NullOr(GbifTaxonId),
  hasIdConflictWarning: Schema.Boolean,
  taxonomy: Schema.NullOr(GbifTaxonomySummary),
  height: Schema.NullOr(HeightSummary),
})
export type ArticleDocumentValue = typeof ArticleDocumentValue.Type
