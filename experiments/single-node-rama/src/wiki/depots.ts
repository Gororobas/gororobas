import { Schema, SchemaGetter } from "effect"

import { defineDepot, defineVersionedDepot } from "../rama/index.js"
import {
  ArticleNameClaimEvent,
  ClaimEvaluatedEvent,
  ClaimReportSettledEvent,
  ClaimReportedEvent,
  DEFAULT_GBIF_CHECKLIST_KEY,
  ExternalFetchFailedEvent,
  GbifTaxonIdClaimEvent,
  GbifTaxonIdClaimEventV1,
  GbifTaxonMetadataReceivedEvent,
  HeightClaimEvent,
  PersonReportedEvent,
  PersonSignedUpEvent,
  PersonStandingDecidedEvent,
  PersonVouchedEvent,
  PlaceClimateProfileComputedEvent,
  ProfileContextRecordedEvent,
  VouchWithdrawnEvent,
  WikidataIdClaimEvent,
  WikidataRecordReceivedEvent,
} from "./schemas.js"

/**
 * Upcaster from historical GbifTaxonIdClaim V1 (optional `checklistKey`) to V2
 * (explicit `checklistKey` stamped at append time so replay never drifts if defaults change).
 */
const GbifTaxonIdClaimV1ToV2 = GbifTaxonIdClaimEventV1.pipe(
  Schema.decodeTo(Schema.toType(GbifTaxonIdClaimEvent), {
    decode: SchemaGetter.transform((v1) => ({
      claimId: v1.claimId,
      articleId: v1.articleId,
      taxonId: v1.taxonId,
      checklistKey: v1.checklistKey ?? DEFAULT_GBIF_CHECKLIST_KEY,
      provenance: v1.provenance,
      claimedAt: v1.claimedAt,
    })),
    encode: SchemaGetter.transform((v2) => v2),
  }),
)

export const WikiDepots = {
  PersonSignedUp: defineDepot("PersonSignedUp", PersonSignedUpEvent, {
    description: "New person registered on Gororobas (optionally bootstrap-vouched).",
  }),
  PersonVouched: defineDepot("PersonVouched", PersonVouchedEvent, {
    description: "An existing vouched member vouches for a newcomer.",
  }),
  VouchWithdrawn: defineDepot("VouchWithdrawn", VouchWithdrawnEvent, {
    description: "A voucher withdraws a previously granted vouch.",
  }),
  PersonReported: defineDepot("PersonReported", PersonReportedEvent, {
    description: "Person-level report filed by a member or automated signal.",
  }),
  PersonStandingDecided: defineDepot("PersonStandingDecided", PersonStandingDecidedEvent, {
    description: "Moderator standing decision: BLOCK, UNBLOCK, REVOKE_VOUCHES, or KEEP.",
  }),
  ClaimReported: defineDepot("ClaimReported", ClaimReportedEvent, {
    description: "Conduct or quality report targeting a claim or external observation value.",
  }),
  ClaimReportSettled: defineDepot("ClaimReportSettled", ClaimReportSettledEvent, {
    description: "Moderator verdict settling one or more open claim reports.",
  }),
  ClaimEvaluated: defineDepot("ClaimEvaluated", ClaimEvaluatedEvent, {
    description: "Curator evaluation approving or rejecting an external ID claim.",
  }),
  ArticleNameClaim: defineDepot("ArticleNameClaim", ArticleNameClaimEvent, {
    description: "Multilingual name claim contributed for a wiki article.",
  }),
  HeightClaim: defineDepot("HeightClaim", HeightClaimEvent, {
    description: "Plant/cultivar height range observation with provenance and optional context.",
  }),
  WikidataIdClaim: defineDepot("WikidataIdClaim", WikidataIdClaimEvent, {
    description: "Contributor claim linking an article to a Wikidata Q-ID.",
  }),
  GbifTaxonIdClaim: defineVersionedDepot("GbifTaxonIdClaim", {
    currentVersion: 2,
    current: GbifTaxonIdClaimEvent,
    upcasters: {
      1: GbifTaxonIdClaimV1ToV2,
    },
    description: "Contributor claim linking an article to a GBIF taxon ID (versioned V1->V2).",
  }),
  ProfileContextRecorded: defineDepot("ProfileContextRecorded", ProfileContextRecordedEvent, {
    description: "Immutable growing-context timeline entry added or deleted on a profile.",
  }),
  PlaceClimateProfileComputed: defineDepot(
    "PlaceClimateProfileComputed",
    PlaceClimateProfileComputedEvent,
    { description: "Climate & elevation-band profile computed for a place article." },
  ),
  WikidataRecordReceived: defineDepot("WikidataRecordReceived", WikidataRecordReceivedEvent, {
    description: "Structured Wikidata entity payload fetched by FetchWikidataWorkflow.",
  }),
  GbifTaxonMetadataReceived: defineDepot(
    "GbifTaxonMetadataReceived",
    GbifTaxonMetadataReceivedEvent,
    { description: "Structured GBIF taxonomy & vernacular names fetched by FetchGbifWorkflow." },
  ),
  ExternalFetchFailed: defineDepot("ExternalFetchFailed", ExternalFetchFailedEvent, {
    description: "Permanent NOT_FOUND or REDIRECTED error recorded by an external fetch workflow.",
  }),
} as const
