import { DateTime, Effect, Option } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiPStates } from "../pstates.js"
import {
  type PersonId,
  type VoucherRecordEntry,
  type VoucherRecordOutcome,
  compareStrings,
} from "../schemas.js"

/**
 * Pure View stage (`kind: "view"`): recomputes VoucherRecordsByPersonId in O(affected vouchers)
 * via `VouchersByVouchee` reverse index (or all vouchers during a zero-replay pure-view rebuild).
 */
export const SummarizeVoucherRecordsStage = defineStage({
  id: "SummarizeVoucherRecords",
  kind: "view",
  version: "2",
  description: "Pure view summarizing voucher accountability outcomes per voucher.",
  inputDepots: [],
  inputPStates: [
    WikiPStates.VouchesByVoucherId,
    WikiPStates.VouchersByVouchee,
    WikiPStates.StandingByPersonId,
    WikiPStates.ReportOutcomesByPersonId,
    WikiPStates.PersonStandingTimeline,
  ],
  outputPStates: [WikiPStates.VoucherRecordsByPersonId],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedVouchers = new Set<PersonId>()

      for (const voucherId of ctx.deltaKeys(WikiPStates.VouchesByVoucherId)) {
        affectedVouchers.add(voucherId)
      }

      const changedVouchees = new Set<PersonId>([
        ...ctx.deltaKeys(WikiPStates.StandingByPersonId),
        ...ctx.deltaKeys(WikiPStates.ReportOutcomesByPersonId),
        ...ctx.deltaKeys(WikiPStates.PersonStandingTimeline),
      ])
      for (const voucheeId of changedVouchees) {
        const vouchers = yield* ctx.readPartition(WikiPStates.VouchersByVouchee, voucheeId)
        for (const voucherId of vouchers.keys()) {
          affectedVouchers.add(voucherId)
        }
      }

      // During a zero-replay pure-view rebuild, deltaKeys is empty -> seed from all vouchers once.
      if (affectedVouchers.size === 0) {
        const allVouches = yield* ctx.readAllPartitions(WikiPStates.VouchesByVoucherId)
        for (const voucherId of allVouches.keys()) {
          affectedVouchers.add(voucherId)
        }
      }

      for (const voucherId of [...affectedVouchers].sort(compareStrings)) {
        const vouchesMap = yield* ctx.readPartition(WikiPStates.VouchesByVoucherId, voucherId)
        if (vouchesMap.size === 0) {
          yield* ctx.remove(WikiPStates.VoucherRecordsByPersonId, voucherId)
          continue
        }

        const records: VoucherRecordEntry[] = []
        for (const vouch of vouchesMap.values()) {
          const vouchedAtMs = DateTime.toEpochMillis(vouch.vouchedAt)
          const cutoffMs =
            vouch.withdrawnAt !== null
              ? DateTime.toEpochMillis(vouch.withdrawnAt)
              : Number.POSITIVE_INFINITY

          const timeline = Option.getOrUndefined(
            yield* ctx.read(WikiPStates.PersonStandingTimeline, vouch.vouchedPersonId),
          )
          const standing = Option.getOrUndefined(
            yield* ctx.read(WikiPStates.StandingByPersonId, vouch.vouchedPersonId),
          )
          const reportOutcomes = Option.getOrUndefined(
            yield* ctx.read(WikiPStates.ReportOutcomesByPersonId, vouch.vouchedPersonId),
          )

          const blockBeforeCutoff = timeline?.decisions.find((d) => {
            const ms = DateTime.toEpochMillis(d.decidedAt)
            return d.decision === "BLOCK" && ms >= vouchedAtMs && ms <= cutoffMs
          })
          const revokeBeforeCutoff = timeline?.decisions.find((d) => {
            const ms = DateTime.toEpochMillis(d.decidedAt)
            return d.decision === "REVOKE_VOUCHES" && ms >= vouchedAtMs && ms <= cutoffMs
          })
          const conductBeforeCutoff = (reportOutcomes?.upheldConductVerdicts ?? []).filter((v) => {
            const ms = DateTime.toEpochMillis(v.settledAt)
            return ms >= vouchedAtMs && ms <= cutoffMs
          })

          // Precedence: BLOCKED > REVOKED > UPHELD_CONDUCT_VERDICTS > WITHDRAWN > IN_GOOD_STANDING.
          let outcome: VoucherRecordOutcome
          if (blockBeforeCutoff !== undefined) {
            outcome = {
              _tag: "BLOCKED",
              reason: blockBeforeCutoff.reason,
              blockedAt: blockBeforeCutoff.decidedAt,
            }
          } else if (
            standing?._tag === "BLOCKED" &&
            DateTime.toEpochMillis(standing.decidedAt) >= vouchedAtMs &&
            DateTime.toEpochMillis(standing.decidedAt) <= cutoffMs
          ) {
            outcome = {
              _tag: "BLOCKED",
              reason: standing.reason,
              blockedAt: standing.decidedAt,
            }
          } else if (revokeBeforeCutoff !== undefined) {
            outcome = {
              _tag: "REVOKED",
              revokedAt: revokeBeforeCutoff.decidedAt,
            }
          } else if (conductBeforeCutoff.length > 0) {
            outcome = {
              _tag: "UPHELD_CONDUCT_VERDICTS",
              targetKeys: conductBeforeCutoff.map((v) => v.targetKey),
            }
          } else if (vouch.withdrawnAt !== null) {
            outcome = {
              _tag: "WITHDRAWN",
              withdrawnAt: vouch.withdrawnAt,
            }
          } else {
            outcome = { _tag: "IN_GOOD_STANDING" }
          }

          records.push({
            vouchedPersonId: vouch.vouchedPersonId,
            vouchedAt: vouch.vouchedAt,
            withdrawnAt: vouch.withdrawnAt,
            outcome,
          })
        }

        yield* ctx.write(WikiPStates.VoucherRecordsByPersonId, voucherId, records)
      }
    }),
})

export const VoucherRecordsSlice = defineSlice({
  name: "voucher-records",
  pstates: [WikiPStates.VoucherRecordsByPersonId],
  stages: [SummarizeVoucherRecordsStage],
})
