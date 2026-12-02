import { DateTime, Effect, Option, Schema } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiDepots } from "../depots.js"
import { WikiPStates } from "../pstates.js"
import {
  GbifTaxonId,
  type PersonId,
  WikidataId,
  compareStrings,
  isConductReason,
  safeMinNumber,
  utcMs,
} from "../schemas.js"

/**
 * O(affected) incremental maintenance of the structured SQLite TablePState `ModerationQueue`!
 * Instead of rewriting a single `"global"` JSON blob on every microbatch, each queue item
 * lives as its own indexed row keyed by deterministic `rowKey` with SQL-indexed priority,
 * category, sort_key, and search_text.
 */
export const BuildModerationQueueStage = defineStage({
  id: "BuildModerationQueue",
  kind: "fold",
  version: "2",
  description: "O(affected) incremental SQLite table projection for prioritized moderation queue items.",
  inputDepots: [WikiDepots.ExternalFetchFailed],
  inputPStates: [
    WikiPStates.WikidataIdConflicts,
    WikiPStates.GbifTaxonIdConflicts,
    WikiPStates.ClaimVisibilityById,
    WikiPStates.ArticlesByWikidataId,
    WikiPStates.ArticlesByGbifTaxonId,
    WikiPStates.ReportOutcomesByPersonId,
    WikiPStates.OpenPersonReportsByPersonId,
    WikiPStates.VouchesByVoucherId,
    WikiPStates.VouchersByVouchee,
    WikiPStates.StandingByPersonId,
  ],
  outputPStates: [WikiPStates.ModerationQueue, WikiPStates.FailedExternalFetches],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedFailedKeys = new Set<string>()

      for (const record of ctx.records(WikiDepots.ExternalFetchFailed)) {
        const targetKey =
          record.payload.target._tag === "WIKIDATA"
            ? `wd:${record.payload.target.wikidataId}`
            : `gbif:${record.payload.target.taxonId}:${record.payload.target.checklistKey}`
        yield* ctx.write(WikiPStates.FailedExternalFetches, targetKey, {
          articleId: record.payload.articleId,
          targetKind: record.payload.target._tag,
          targetId:
            record.payload.target._tag === "WIKIDATA"
              ? record.payload.target.wikidataId
              : record.payload.target.taxonId,
          checklistKey:
            record.payload.target._tag === "GBIF" ? record.payload.target.checklistKey : null,
          errorKind: record.payload.error._tag,
          failedAt: record.payload.failedAt,
        })
        affectedFailedKeys.add(targetKey)
      }

      // 1. Wikidata ID conflicts (O(changed wikidataIds))
      for (const wikidataId of ctx.deltaKeys(WikiPStates.WikidataIdConflicts)) {
        const rowKey = `wd-conflict:${wikidataId}`
        const conflict = yield* ctx.read(WikiPStates.WikidataIdConflicts, wikidataId)
        if (Option.isSome(conflict)) {
          yield* ctx.upsertTableRow(WikiPStates.ModerationQueue, rowKey, {
            _tag: "WIKIDATA_ID_CONFLICT",
            wikidataId,
            since: conflict.value.since,
          })
        } else {
          yield* ctx.deleteTableRow(WikiPStates.ModerationQueue, rowKey)
        }
      }

      // 2. GBIF Taxon ID conflicts (O(changed taxonIds))
      for (const taxonId of ctx.deltaKeys(WikiPStates.GbifTaxonIdConflicts)) {
        const rowKey = `gbif-conflict:${taxonId}`
        const conflict = yield* ctx.read(WikiPStates.GbifTaxonIdConflicts, taxonId)
        if (Option.isSome(conflict)) {
          yield* ctx.upsertTableRow(WikiPStates.ModerationQueue, rowKey, {
            _tag: "GBIF_TAXON_ID_CONFLICT",
            taxonId,
            since: conflict.value.since,
          })
        } else {
          yield* ctx.deleteTableRow(WikiPStates.ModerationQueue, rowKey)
        }
      }

      // 3. Open claim reports (O(changed claim targets))
      for (const targetKey of ctx.deltaKeys(WikiPStates.ClaimVisibilityById)) {
        const rowKey = `claim-reports:${targetKey}`
        const vis = yield* ctx.read(WikiPStates.ClaimVisibilityById, targetKey)
        if (Option.isSome(vis) && vis.value.openReports.length > 0) {
          const reasons = [...new Set(vis.value.openReports.map((r) => r.reason))].sort(
            compareStrings,
          )
          const hasConductReason = reasons.some(isConductReason)
          const minMs =
            safeMinNumber(
              vis.value.openReports.map((r) => DateTime.toEpochMillis(r.reportedAt)),
            ) ?? 0
          yield* ctx.upsertTableRow(WikiPStates.ModerationQueue, rowKey, {
            _tag: "CLAIM_REPORTS",
            targetKey,
            hasConductReason,
            reasons,
            since: utcMs(minMs),
          })
        } else {
          yield* ctx.deleteTableRow(WikiPStates.ModerationQueue, rowKey)
        }
      }

      // 4. External fetch failures (O(changed failures + changed external ID selections))
      for (const wdId of ctx.deltaKeys(WikiPStates.ArticlesByWikidataId)) {
        affectedFailedKeys.add(`wd:${wdId}`)
      }
      if (ctx.deltaKeys(WikiPStates.ArticlesByGbifTaxonId).size > 0) {
        const changedTaxons = ctx.deltaKeys(WikiPStates.ArticlesByGbifTaxonId)
        const allFailed = yield* ctx.readAll(WikiPStates.FailedExternalFetches)
        for (const [k, rec] of allFailed) {
          if (
            rec.targetKind === "GBIF" &&
            changedTaxons.has(Schema.decodeSync(GbifTaxonId)(rec.targetId))
          ) {
            affectedFailedKeys.add(k)
          }
        }
      }
      for (const targetKey of affectedFailedKeys) {
        const rowKey = `fetch-failed:${targetKey}`
        const failedOpt = yield* ctx.read(WikiPStates.FailedExternalFetches, targetKey)
        if (Option.isNone(failedOpt)) {
          yield* ctx.deleteTableRow(WikiPStates.ModerationQueue, rowKey)
          continue
        }
        const failed = failedOpt.value
        const stillSelected =
          failed.targetKind === "WIKIDATA"
            ? Option.getOrUndefined(
                yield* ctx.read(
                  WikiPStates.ArticlesByWikidataId,
                  Schema.decodeSync(WikidataId)(failed.targetId),
                ),
              )?.articleId === failed.articleId
            : Option.getOrUndefined(
                yield* ctx.read(
                  WikiPStates.ArticlesByGbifTaxonId,
                  Schema.decodeSync(GbifTaxonId)(failed.targetId),
                ),
              )?.articleId === failed.articleId
        if (stillSelected) {
          yield* ctx.upsertTableRow(WikiPStates.ModerationQueue, rowKey, {
            _tag: "EXTERNAL_FETCH_FAILED",
            articleId: failed.articleId,
            targetKey,
            errorKind: failed.errorKind,
            since: failed.failedAt,
          })
        } else {
          yield* ctx.deleteTableRow(WikiPStates.ModerationQueue, rowKey)
        }
      }

      // 5. Open person reports (O(changed people))
      for (const personId of ctx.deltaKeys(WikiPStates.OpenPersonReportsByPersonId)) {
        const rowKey = `person-reports:${personId}`
        const reportsOpt = yield* ctx.read(WikiPStates.OpenPersonReportsByPersonId, personId)
        if (Option.isSome(reportsOpt) && reportsOpt.value.length > 0) {
          const reasons = [...new Set(reportsOpt.value.map((r) => r.reason))].sort(compareStrings)
          const priority =
            reasons.includes("AUTOMATED") || reasons.includes("IMPERSONATION") ? "HIGH" : "NORMAL"
          const minMs =
            safeMinNumber(
              reportsOpt.value.map((r) => DateTime.toEpochMillis(r.reportedAt)),
            ) ?? 0
          yield* ctx.upsertTableRow(WikiPStates.ModerationQueue, rowKey, {
            _tag: "PERSON_REPORTS",
            personId,
            reasons,
            priority,
            since: utcMs(minMs),
          })
        } else {
          yield* ctx.deleteTableRow(WikiPStates.ModerationQueue, rowKey)
        }
      }

      // 6. Repeated conduct verdicts (O(changed report outcomes + standing))
      const affectedOutcomePeople = new Set<PersonId>([
        ...ctx.deltaKeys(WikiPStates.ReportOutcomesByPersonId),
        ...ctx.deltaKeys(WikiPStates.StandingByPersonId),
      ])
      for (const personId of affectedOutcomePeople) {
        const rowKey = `repeated-conduct:${personId}`
        const outcomeOpt = yield* ctx.read(WikiPStates.ReportOutcomesByPersonId, personId)
        const standingOpt = yield* ctx.read(WikiPStates.StandingByPersonId, personId)
        if (
          Option.isSome(outcomeOpt) &&
          outcomeOpt.value.upheldConductVerdicts.length >= 2 &&
          Option.getOrUndefined(standingOpt)?._tag !== "BLOCKED"
        ) {
          const minMs =
            safeMinNumber(
              outcomeOpt.value.upheldConductVerdicts.map((v) =>
                DateTime.toEpochMillis(v.settledAt),
              ),
            ) ?? 0
          yield* ctx.upsertTableRow(WikiPStates.ModerationQueue, rowKey, {
            _tag: "REPEATED_CONDUCT_VERDICTS",
            personId,
            verdictCount: outcomeOpt.value.upheldConductVerdicts.length,
            since: utcMs(minMs),
          })
        } else {
          yield* ctx.deleteTableRow(WikiPStates.ModerationQueue, rowKey)
        }
      }

      // 7. Blocked voucher -> vouchee review (O(changed vouchers & vouchees))
      const affectedVouchers = new Set<PersonId>([
        ...ctx.deltaKeys(WikiPStates.VouchesByVoucherId),
        ...ctx.deltaKeys(WikiPStates.StandingByPersonId),
      ])
      for (const personId of ctx.deltaKeys(WikiPStates.StandingByPersonId)) {
        const vouchersOf = yield* ctx.readPartition(WikiPStates.VouchersByVouchee, personId)
        for (const voucherId of vouchersOf.keys()) affectedVouchers.add(voucherId)
      }
      for (const voucherId of affectedVouchers) {
        const vouches = yield* ctx.readPartition(WikiPStates.VouchesByVoucherId, voucherId)
        if (vouches.size === 0) continue
        const voucherStanding = Option.getOrUndefined(
          yield* ctx.read(WikiPStates.StandingByPersonId, voucherId),
        )
        const seenVouchees = new Set<PersonId>()
        for (const vouch of vouches.values()) {
          if (seenVouchees.has(vouch.vouchedPersonId)) continue
          seenVouchees.add(vouch.vouchedPersonId)
          const rowKey = `blocked-voucher:${voucherId}:${vouch.vouchedPersonId}`
          const voucheeStanding = Option.getOrUndefined(
            yield* ctx.read(WikiPStates.StandingByPersonId, vouch.vouchedPersonId),
          )
          const hasActiveVouch = [...vouches.values()].some(
            (v) => v.vouchedPersonId === vouch.vouchedPersonId && v.withdrawnAt === null,
          )
          if (
            voucherStanding?._tag === "BLOCKED" &&
            hasActiveVouch &&
            voucheeStanding?._tag === "VOUCHED"
          ) {
            yield* ctx.upsertTableRow(WikiPStates.ModerationQueue, rowKey, {
              _tag: "BLOCKED_VOUCHER_VOUCHEE_REVIEW",
              voucherId,
              vouchedPersonId: vouch.vouchedPersonId,
              since: voucherStanding.decidedAt,
            })
          } else {
            yield* ctx.deleteTableRow(WikiPStates.ModerationQueue, rowKey)
          }
        }
      }
    }),
})

export const ModerationQueueSlice = defineSlice({
  name: "moderation-queue",
  depots: [WikiDepots.ExternalFetchFailed],
  pstates: [WikiPStates.ModerationQueue, WikiPStates.FailedExternalFetches],
  stages: [BuildModerationQueueStage],
})
