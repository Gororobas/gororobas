import { Effect, Option } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiDepots } from "../depots.js"
import { WikiPStates } from "../pstates.js"
import {
  type ClaimReportReason,
  type ConductReportReason,
  type PersonId,
  type TargetKey,
  compareStrings,
  isConductReason,
  targetKeyOf,
} from "../schemas.js"

/**
 * Resolves ClaimVisibilityById and ReportOutcomesByPersonId in strict O(affected) time:
 * - Uses subindexed reverse indexes `TargetsByReporter` & `TargetsByAuthor` (ZERO `readAll` scans!).
 * - Fixes the `settledReasons` loophole: ONLY reasons from reports explicitly listed in
 *   `latestVerdict.reportIds` (and filed by non-blocked reporters) count as settled.
 */
export const ResolveClaimVisibilityStage = defineStage({
  id: "ResolveClaimVisibility",
  kind: "fold",
  version: "2",
  description: "O(affected) claim visibility & person report outcome resolution.",
  inputDepots: [WikiDepots.ClaimReported, WikiDepots.ClaimReportSettled],
  inputPStates: [WikiPStates.StandingByPersonId],
  outputPStates: [
    WikiPStates.ClaimVisibilityById,
    WikiPStates.ReportOutcomesByPersonId,
    WikiPStates.ClaimReportHistory,
    WikiPStates.TargetsByReporter,
    WikiPStates.TargetsByAuthor,
  ],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedTargets = new Set<TargetKey>()
      const affectedPeople = new Set<PersonId>()

      const ordered = ctx.recordsInOrder([
        WikiDepots.ClaimReported,
        WikiDepots.ClaimReportSettled,
      ])

      for (const item of ordered) {
        if (item.depot === "ClaimReported") {
          const payload = item.record.payload
          const key = targetKeyOf(payload.target)
          affectedTargets.add(key)
          affectedPeople.add(payload.reporterId)

          const existing = Option.getOrElse(
            yield* ctx.read(WikiPStates.ClaimReportHistory, key),
            () => ({ reports: [], verdicts: [] }),
          )
          yield* ctx.write(WikiPStates.ClaimReportHistory, key, {
            ...existing,
            reports: [
              ...existing.reports,
              {
                reportId: payload.reportId,
                articleId: payload.articleId,
                reason: payload.reason,
                reporterId: payload.reporterId,
                reportedAt: payload.reportedAt,
                offset: item.record.offset,
              },
            ],
          })
          yield* ctx.writeSubkey(WikiPStates.TargetsByReporter, payload.reporterId, key, true)
        } else {
          const payload = item.record.payload
          const key = targetKeyOf(payload.target)
          affectedTargets.add(key)

          const existing = Option.getOrElse(
            yield* ctx.read(WikiPStates.ClaimReportHistory, key),
            () => ({ reports: [], verdicts: [] }),
          )
          yield* ctx.write(WikiPStates.ClaimReportHistory, key, {
            ...existing,
            verdicts: [
              ...existing.verdicts,
              {
                reportIds: [...payload.reportIds],
                verdict: payload.verdict,
                note: payload.note,
                authorIds: [...payload.authorIds],
                settledByPersonId: payload.settledByPersonId,
                settledAt: payload.settledAt,
                offset: item.record.offset,
              },
            ],
          })
          for (const authorId of payload.authorIds) {
            yield* ctx.writeSubkey(WikiPStates.TargetsByAuthor, authorId, key, true)
            affectedPeople.add(authorId)
          }
          // Every reporter of this target may have their upheld/kept/open counts changed.
          for (const report of existing.reports) {
            affectedPeople.add(report.reporterId)
          }
        }
      }

      // If any person's standing changed (e.g. BLOCKED or UNBLOCKED), re-evaluate their reported targets!
      for (const personId of ctx.deltaKeys(WikiPStates.StandingByPersonId)) {
        const reportedTargets = yield* ctx.readPartition(WikiPStates.TargetsByReporter, personId)
        for (const targetKey of reportedTargets.keys()) {
          affectedTargets.add(targetKey)
        }
        if (reportedTargets.size > 0) {
          affectedPeople.add(personId)
        }
      }

      const standingCache = new Map<PersonId, boolean>()
      const isReporterBlocked = (reporterId: PersonId) =>
        Effect.gen(function* () {
          const cached = standingCache.get(reporterId)
          if (cached !== undefined) return cached
          const standing = yield* ctx.read(WikiPStates.StandingByPersonId, reporterId)
          const blocked = Option.isSome(standing) && standing.value._tag === "BLOCKED"
          standingCache.set(reporterId, blocked)
          return blocked
        })

      // Recompute ClaimVisibilityById ONLY for affectedTargets
      for (const targetKey of [...affectedTargets].sort(compareStrings)) {
        const history = Option.getOrElse(
          yield* ctx.read(WikiPStates.ClaimReportHistory, targetKey),
          () => ({ reports: [], verdicts: [] }),
        )
        const latestVerdict = history.verdicts[history.verdicts.length - 1]
        const latestVerdictOffset = latestVerdict?.offset ?? 0

        // Fixed loophole: ONLY reasons explicitly settled in `latestVerdict.reportIds`
        // from non-blocked reporters count as settled reasons!
        const settledReasons = new Set<ClaimReportReason>()
        if (latestVerdict !== undefined) {
          const settledReportIds = new Set(latestVerdict.reportIds)
          for (const report of history.reports) {
            if (!settledReportIds.has(report.reportId)) continue
            if (yield* isReporterBlocked(report.reporterId)) continue
            settledReasons.add(report.reason)
          }
        }

        const openReports: {
          readonly reportId: (typeof history.reports)[number]["reportId"]
          readonly reason: ClaimReportReason
          readonly reporterId: PersonId
          readonly reportedAt: (typeof history.reports)[number]["reportedAt"]
        }[] = []
        for (const report of history.reports) {
          if (report.offset <= latestVerdictOffset) continue
          if (yield* isReporterBlocked(report.reporterId)) continue
          if (latestVerdict !== undefined && settledReasons.has(report.reason)) continue
          openReports.push({
            reportId: report.reportId,
            reason: report.reason,
            reporterId: report.reporterId,
            reportedAt: report.reportedAt,
          })
          affectedPeople.add(report.reporterId)
        }

        const hasOpenConduct = openReports.some((r) => isConductReason(r.reason))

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

      // Incrementally recompute ReportOutcomesByPersonId ONLY for affectedPeople via reverse indexes!
      for (const personId of [...affectedPeople].sort(compareStrings)) {
        const asReporter = yield* ctx.readPartition(WikiPStates.TargetsByReporter, personId)
        const asAuthor = yield* ctx.readPartition(WikiPStates.TargetsByAuthor, personId)
        const relevantTargets = new Set<TargetKey>([...asReporter.keys(), ...asAuthor.keys()])

        const upheldConductVerdicts: {
          readonly targetKey: TargetKey
          readonly reportIds: readonly (typeof WikiPStates.ClaimReportHistory.valueSchema.Type)["reports"][number]["reportId"][]
          readonly reasons: readonly ConductReportReason[]
          readonly settledAt: (typeof WikiPStates.ClaimReportHistory.valueSchema.Type)["verdicts"][number]["settledAt"]
        }[] = []
        let upheld = 0
        let kept = 0
        let open = 0

        for (const targetKey of [...relevantTargets].sort(compareStrings)) {
          const histOpt = yield* ctx.read(WikiPStates.ClaimReportHistory, targetKey)
          if (Option.isNone(histOpt)) continue
          const history = histOpt.value
          const reportById = new Map(history.reports.map((r) => [r.reportId, r]))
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

            if (
              verdict.verdict === "CENSOR" &&
              conductReasons.length > 0 &&
              verdict.authorIds.includes(personId)
            ) {
              upheldConductVerdicts.push({
                targetKey,
                reportIds: [...verdict.reportIds],
                reasons: conductReasons,
                settledAt: verdict.settledAt,
              })
            }

            for (const report of settledReports) {
              if (report.reporterId !== personId) continue
              if (verdict.verdict === "CENSOR") upheld += 1
              else kept += 1
            }
          }

          const settledReasons = new Set<ClaimReportReason>()
          if (latestVerdict !== undefined) {
            const settledIds = new Set(latestVerdict.reportIds)
            for (const report of history.reports) {
              if (!settledIds.has(report.reportId)) continue
              if (yield* isReporterBlocked(report.reporterId)) continue
              settledReasons.add(report.reason)
            }
          }

          for (const report of history.reports) {
            if (
              report.reporterId === personId &&
              report.offset > latestVerdictOffset &&
              !(yield* isReporterBlocked(report.reporterId)) &&
              (latestVerdict === undefined || !settledReasons.has(report.reason))
            ) {
              open += 1
            }
          }
        }

        if (upheldConductVerdicts.length === 0 && upheld === 0 && kept === 0 && open === 0) {
          yield* ctx.remove(WikiPStates.ReportOutcomesByPersonId, personId)
        } else {
          yield* ctx.write(WikiPStates.ReportOutcomesByPersonId, personId, {
            upheldConductVerdicts,
            reports: { upheld, kept, open },
          })
        }
      }
    }),
})

export const ClaimVisibilitySlice = defineSlice({
  name: "claim-visibility",
  depots: [WikiDepots.ClaimReported, WikiDepots.ClaimReportSettled],
  pstates: [
    WikiPStates.ClaimVisibilityById,
    WikiPStates.ReportOutcomesByPersonId,
    WikiPStates.ClaimReportHistory,
    WikiPStates.TargetsByReporter,
    WikiPStates.TargetsByAuthor,
  ],
  stages: [ResolveClaimVisibilityStage],
})
