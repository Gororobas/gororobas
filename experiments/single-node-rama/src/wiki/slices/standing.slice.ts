import { DateTime, Effect, Option } from "effect"

import {
  CommandRejectedError,
  type DepotOffset,
  defineGuardedCommand,
  defineSlice,
  defineStage,
} from "../../rama/index.js"
import { WikiDepots } from "../depots.js"
import { computeVouchAllowance, deriveStandingFromTimeline } from "../logic/standing.js"
import { WikiPStates } from "../pstates.js"
import type { PersonId } from "../schemas.js"

export interface VouchForPersonInput {
  readonly voucherId: PersonId
  readonly vouchedPersonId: PersonId
  readonly reason: string
  readonly commandId: string
  /** Optional explicit timestamp so retries with identical input never trigger CommandIdConflictError. */
  readonly vouchedAt?: DateTime.Utc
}

export const VouchForPersonCommand = defineGuardedCommand<
  "VouchForPerson",
  VouchForPersonInput,
  { readonly offset: DepotOffset; readonly deduplicated: boolean },
  readonly [
    typeof WikiPStates.StandingByPersonId,
    typeof WikiPStates.VoucherRecordsByPersonId,
    typeof WikiPStates.VouchesByVoucherId,
  ],
  readonly [typeof WikiDepots.PersonVouched]
>({
  name: "VouchForPerson",
  description:
    "Serialized TOCTOU-safe command checking voucher standing & allowance before emitting PersonVouched.",
  readPStates: [
    WikiPStates.StandingByPersonId,
    WikiPStates.VoucherRecordsByPersonId,
    WikiPStates.VouchesByVoucherId,
  ],
  emitDepots: [WikiDepots.PersonVouched],
  run: ({ input, now, read, readPartition, emit }) =>
    Effect.gen(function* () {
      const vouchedAt = input.vouchedAt ?? now

      // 1. Check idempotent retry BEFORE stateful guards if caller reused an already-committed vouch!
      const existingVouches = yield* readPartition(WikiPStates.VouchesByVoucherId, input.voucherId)

      const matchingExisting = [...existingVouches.values()].find(
        (entry) =>
          entry.vouchedPersonId === input.vouchedPersonId &&
          DateTime.toEpochMillis(entry.vouchedAt) === DateTime.toEpochMillis(vouchedAt),
      )
      if (matchingExisting !== undefined) {
        return yield* emit(
          WikiDepots.PersonVouched,
          {
            voucherId: input.voucherId,
            vouchedPersonId: input.vouchedPersonId,
            reason: input.reason,
            vouchedAt,
          },
          input.commandId,
        )
      }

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

      const alreadyActivelyVouched = [...existingVouches.values()].some(
        (entry) => entry.vouchedPersonId === input.vouchedPersonId && entry.withdrawnAt === null,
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
      const allowance = computeVouchAllowance(voucherRecords, vouchedAt)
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
          vouchedAt,
        },
        input.commandId,
      )
    }),
})

export const ResolvePersonStandingStage = defineStage({
  id: "ResolvePersonStanding",
  kind: "fold",
  version: "2",
  description: "Folds signup, vouch, withdrawal, report & standing decision depots into StandingByPersonId.",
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
    WikiPStates.VouchersByVouchee,
    WikiPStates.OpenPersonReportsByPersonId,
    WikiPStates.PersonStandingTimeline,
  ],
  run: (ctx) =>
    Effect.gen(function* () {
      const ordered = ctx.recordsInOrder([
        WikiDepots.PersonSignedUp,
        WikiDepots.PersonVouched,
        WikiDepots.VouchWithdrawn,
        WikiDepots.PersonReported,
        WikiDepots.PersonStandingDecided,
      ])

      const affectedPeople = new Set<PersonId>()

      const loadTimeline = (personId: PersonId) =>
        ctx.read(WikiPStates.PersonStandingTimeline, personId).pipe(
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
        if (item.depot === "PersonSignedUp") {
          const payload = item.record.payload
          const timeline = yield* loadTimeline(payload.personId)
          yield* ctx.write(WikiPStates.PersonStandingTimeline, payload.personId, {
            ...timeline,
            bootstrapVouched: timeline.bootstrapVouched || Boolean(payload.bootstrapVouched),
          })
          affectedPeople.add(payload.personId)
        } else if (item.depot === "PersonVouched") {
          const payload = item.record.payload
          const vouchKey = `${String(item.record.offset).padStart(12, "0")}:${payload.vouchedPersonId}`
          const timeline = yield* loadTimeline(payload.vouchedPersonId)
          yield* ctx.write(WikiPStates.PersonStandingTimeline, payload.vouchedPersonId, {
            ...timeline,
            vouches: [
              ...timeline.vouches,
              {
                vouchKey,
                voucherId: payload.voucherId,
                reason: payload.reason,
                vouchedAt: payload.vouchedAt,
                withdrawnAt: null,
                offset: item.record.offset,
              },
            ],
          })
          affectedPeople.add(payload.vouchedPersonId)

          yield* ctx.writeSubkey(WikiPStates.VouchesByVoucherId, payload.voucherId, vouchKey, {
            vouchKey,
            vouchedPersonId: payload.vouchedPersonId,
            vouchedAt: payload.vouchedAt,
            withdrawnAt: null,
          })
          yield* ctx.writeSubkey(
            WikiPStates.VouchersByVouchee,
            payload.vouchedPersonId,
            payload.voucherId,
            true,
          )
        } else if (item.depot === "VouchWithdrawn") {
          const payload = item.record.payload
          const timeline = yield* loadTimeline(payload.vouchedPersonId)
          let matchedVouchKey: string | undefined
          const vouches = timeline.vouches.map((vouch) => {
            if (
              matchedVouchKey === undefined &&
              vouch.voucherId === payload.voucherId &&
              vouch.withdrawnAt === null
            ) {
              matchedVouchKey = vouch.vouchKey
              return { ...vouch, withdrawnAt: payload.withdrawnAt }
            }
            return vouch
          })
          yield* ctx.write(WikiPStates.PersonStandingTimeline, payload.vouchedPersonId, {
            ...timeline,
            vouches,
          })
          affectedPeople.add(payload.vouchedPersonId)

          if (matchedVouchKey !== undefined) {
            const existing = yield* ctx.readSubkey(
              WikiPStates.VouchesByVoucherId,
              payload.voucherId,
              matchedVouchKey,
            )
            if (Option.isSome(existing)) {
              yield* ctx.writeSubkey(
                WikiPStates.VouchesByVoucherId,
                payload.voucherId,
                matchedVouchKey,
                {
                  ...existing.value,
                  withdrawnAt: payload.withdrawnAt,
                },
              )
            }
          }
        } else if (item.depot === "PersonReported") {
          const payload = item.record.payload
          const timeline = yield* loadTimeline(payload.personId)
          yield* ctx.write(WikiPStates.PersonStandingTimeline, payload.personId, {
            ...timeline,
            reports: [
              ...timeline.reports,
              {
                reportId: payload.reportId,
                reason: payload.reason,
                provenance: payload.provenance,
                reportedAt: payload.reportedAt,
                settled: false,
              },
            ],
          })
          affectedPeople.add(payload.personId)
        } else {
          const payload = item.record.payload
          const timeline = yield* loadTimeline(payload.personId)
          const settledSet = new Set(payload.settlesReportIds)
          yield* ctx.write(WikiPStates.PersonStandingTimeline, payload.personId, {
            ...timeline,
            decisions: [
              ...timeline.decisions,
              {
                decision: payload.decision,
                reason: payload.reason,
                decidedByPersonId: payload.decidedByPersonId,
                decidedAt: payload.decidedAt,
                offset: item.record.offset,
              },
            ],
            reports: timeline.reports.map((report) =>
              settledSet.has(report.reportId) ? { ...report, settled: true } : report,
            ),
          })
          affectedPeople.add(payload.personId)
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
            reportedAt: report.reportedAt,
          }))
        if (openReports.length > 0) {
          yield* ctx.write(WikiPStates.OpenPersonReportsByPersonId, personId, openReports)
        } else {
          yield* ctx.remove(WikiPStates.OpenPersonReportsByPersonId, personId)
        }
      }
    }),
})

export const StandingSlice = defineSlice({
  name: "standing",
  depots: [
    WikiDepots.PersonSignedUp,
    WikiDepots.PersonVouched,
    WikiDepots.VouchWithdrawn,
    WikiDepots.PersonReported,
    WikiDepots.PersonStandingDecided,
  ],
  pstates: [
    WikiPStates.StandingByPersonId,
    WikiPStates.VouchesByVoucherId,
    WikiPStates.VouchersByVouchee,
    WikiPStates.OpenPersonReportsByPersonId,
    WikiPStates.PersonStandingTimeline,
  ],
  stages: [ResolvePersonStandingStage],
  guardedCommands: [VouchForPersonCommand],
})
