import { DateTime, Match } from "effect"

import type { PersonStandingTimeline } from "../pstates.js"
import type { PersonStanding, VoucherRecordEntry } from "../schemas.js"

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Pure fold deriving a person's standing from their immutable timeline.
 * Precedence: BLOCKED > active unwithdrawn vouches after latest REVOKE_VOUCHES > bootstrapVouched > UNVOUCHED.
 */
export function deriveStandingFromTimeline(timeline: PersonStandingTimeline): PersonStanding {
  let lastBlock: PersonStandingTimeline["decisions"][number] | undefined
  let lastRevokeOffset = 0

  for (const decision of timeline.decisions) {
    Match.value(decision.decision).pipe(
      Match.when("BLOCK", () => {
        lastBlock = decision
      }),
      Match.when("UNBLOCK", () => {
        lastBlock = undefined
      }),
      Match.when("REVOKE_VOUCHES", () => {
        lastRevokeOffset = decision.offset
      }),
      Match.when("KEEP", () => {}),
      Match.exhaustive,
    )
  }

  if (lastBlock !== undefined) {
    return {
      _tag: "BLOCKED",
      reason: lastBlock.reason,
      decidedByPersonId: lastBlock.decidedByPersonId,
      decidedAt: lastBlock.decidedAt,
    }
  }

  const activeVouches = timeline.vouches
    .filter((vouch) => vouch.offset > lastRevokeOffset && vouch.withdrawnAt === null)
    .map((vouch) => ({
      voucherId: vouch.voucherId,
      reason: vouch.reason,
      vouchedAt: vouch.vouchedAt,
    }))

  if (activeVouches.length > 0) {
    return { _tag: "VOUCHED", vouches: activeVouches }
  }

  if (timeline.bootstrapVouched && lastRevokeOffset === 0) {
    return { _tag: "VOUCHED", vouches: [] }
  }

  return { _tag: "UNVOUCHED" }
}

export function computeVouchAllowance(
  records: readonly VoucherRecordEntry[],
  now: DateTime.Utc,
): { readonly maxVouches: number; readonly windowMs: number; readonly usedInWindow: number } {
  const nowMs = DateTime.toEpochMillis(now)
  const maturedGoodVouches = records.filter(
    (record) =>
      nowMs - DateTime.toEpochMillis(record.vouchedAt) >= 30 * DAY_MS &&
      record.outcome._tag !== "BLOCKED" &&
      record.outcome._tag !== "REVOKED",
  )
  const hasAnyBlocked = records.some((record) => record.outcome._tag === "BLOCKED")
  const trusted = maturedGoodVouches.length >= 4 && !hasAnyBlocked

  const maxVouches = trusted ? 3 : 1
  const windowMs = trusted ? 7 * DAY_MS : 14 * DAY_MS
  // Withdrawn vouches still count toward the voucher's allowance window.
  const usedInWindow = records.filter(
    (record) => nowMs - DateTime.toEpochMillis(record.vouchedAt) < windowMs,
  ).length
  return { maxVouches, windowMs, usedInWindow }
}
