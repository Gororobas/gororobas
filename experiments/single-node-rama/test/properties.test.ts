import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"

import {
  Path,
  type RamaRuntimeService,
  makeMemoryStorage,
  makeRamaRuntime,
  makeTursoSqlLayer,
  makeTursoStorage,
} from "../src/rama/index.js"
import { assertAllInvariants } from "../src/simulation/simulator.js"
import {
  type ArticleId,
  type ClaimId,
  ClaimReportReason,
  DEFAULT_GBIF_CHECKLIST_KEY,
  type EvaluationId,
  type GbifTaxonId,
  type ObservationId,
  type ObservationValueKey,
  type PersonId,
  type ReportId,
  WikiDepots,
  WikiModuleEffect,
  WikiPStates,
  type WikidataId,
  utcMs,
} from "../src/wiki/index.js"

// ─── Effect Schema-Derived Arbitraries (Zero Direct fast-check Imports!) ──────

const PersonLiteral = Schema.Literals(["founder", "alice", "bob", "carol"])
const NonFounderLiteral = Schema.Literals(["alice", "bob", "carol"])
const ArticleLiteral = Schema.Literals(["a1", "a2", "a3"])
const SmallIdx = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }))
const MinCmSchema = Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 200 }))
const DeltaCmSchema = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 200 }))

const WikiOpSchema = Schema.TaggedUnion({
  Vouch: { voucherId: PersonLiteral, targetId: NonFounderLiteral },
  WithdrawVouch: { voucherId: PersonLiteral, targetId: NonFounderLiteral },
  StandingDecision: {
    personId: NonFounderLiteral,
    decision: Schema.Literals(["BLOCK", "UNBLOCK", "REVOKE_VOUCHES"]),
  },
  HeightClaim: {
    articleId: ArticleLiteral,
    authorId: Schema.NullOr(PersonLiteral),
    minCm: MinCmSchema,
    deltaCm: DeltaCmSchema,
  },
  ReportClaim: {
    claimIndex: SmallIdx,
    reporterId: PersonLiteral,
    reason: ClaimReportReason,
  },
  SettleClaim: {
    claimIndex: SmallIdx,
    verdict: Schema.Literals(["CENSOR", "KEEP", "KEEP_WITH_WARNING"]),
  },
  WikidataIdClaim: {
    articleId: ArticleLiteral,
    wikidataId: Schema.Literals(["Q1", "Q2"]),
    authorId: PersonLiteral,
  },
  EvaluateWikidataClaim: {
    claimIndex: SmallIdx,
    status: Schema.Literals(["APPROVED", "REJECTED"]),
  },
  GbifIdClaim: {
    articleId: ArticleLiteral,
    taxonId: Schema.Literals(["T1", "T2"]),
    authorId: PersonLiteral,
  },
})
type GeneratedWikiOp = typeof WikiOpSchema.Type

const WikiOpsArray = Schema.Array(WikiOpSchema).check(Schema.isMinLength(5), Schema.isMaxLength(25))
const BatchSizesArray = Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))).check(
  Schema.isMinLength(3),
  Schema.isMaxLength(12),
)
const CrashFlagsArray = Schema.Array(Schema.Boolean).check(
  Schema.isMinLength(3),
  Schema.isMaxLength(12),
)
const SingleBatchSize = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))

const SampleObjSchema = Schema.Struct({
  name: Schema.String,
  nested: Schema.Struct({
    count: Schema.Int,
    items: Schema.Array(Schema.Int).check(Schema.isMaxLength(6)),
  }),
})

const ReversibleClaimsSchema = Schema.Array(
  Schema.Struct({
    articleId: ArticleLiteral,
    minCm: MinCmSchema,
    deltaCm: DeltaCmSchema,
  }),
).check(Schema.isMinLength(1), Schema.isMaxLength(8))

function appendGeneratedOps(runtime: RamaRuntimeService, ops: readonly GeneratedWikiOp[]) {
  return Effect.gen(function* () {
    let ts = 1_000_000
    for (const p of ["founder", "alice", "bob", "carol"].map((s) => s as PersonId)) {
      yield* runtime.append(
        WikiDepots.PersonSignedUp,
        { personId: p, signedUpAt: utcMs(ts), bootstrapVouched: p === ("founder" as PersonId) },
        { commandId: `boot-${p}`, ackLevel: "appendAck", timestamp: utcMs(ts) },
      )
    }

    const heightClaims: {
      claimId: ClaimId
      articleId: ArticleId
      authorId: PersonId | null
      valueKey: ObservationValueKey | null
      observationId: ObservationId | null
    }[] = []
    const wdClaimIds: ClaimId[] = []
    const openReportsByTarget = new Map<string, ReportId[]>()

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i]
      if (op === undefined) continue
      ts += 1_000
      const nowUtc = utcMs(ts)

      switch (op._tag) {
        case "Vouch": {
          if (op.voucherId !== op.targetId) {
            yield* runtime.append(
              WikiDepots.PersonVouched,
              {
                voucherId: op.voucherId as PersonId,
                vouchedPersonId: op.targetId as PersonId,
                reason: "pbt vouch",
                vouchedAt: nowUtc,
              },
              { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
            )
          }
          break
        }
        case "WithdrawVouch": {
          yield* runtime.append(
            WikiDepots.VouchWithdrawn,
            {
              voucherId: op.voucherId as PersonId,
              vouchedPersonId: op.targetId as PersonId,
              reason: "pbt withdraw",
              withdrawnAt: nowUtc,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
          )
          break
        }
        case "StandingDecision": {
          yield* runtime.append(
            WikiDepots.PersonStandingDecided,
            {
              personId: op.personId as PersonId,
              decision: op.decision,
              settlesReportIds: [],
              reason: `pbt ${op.decision}`,
              decidedByPersonId: "founder" as PersonId,
              decidedAt: nowUtc,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
          )
          break
        }
        case "HeightClaim": {
          const claimId = `hc-${i}` as ClaimId
          const maxCm = op.minCm + op.deltaCm
          if (op.authorId === null) {
            const observationId = `obs-${i}` as ObservationId
            const valueKey = `Ext/${op.articleId}/height/${op.minCm}-${maxCm}` as ObservationValueKey
            yield* runtime.append(
              WikiDepots.HeightClaim,
              {
                claimId,
                articleId: op.articleId as ArticleId,
                minimumCm: op.minCm,
                maximumCm: maxCm,
                provenance: {
                  _tag: "EXTERNAL_PROVIDER",
                  provider: "Ext",
                  observationId,
                  valueKey,
                },
                context: null,
              },
              { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
            )
            heightClaims.push({
              claimId,
              articleId: op.articleId as ArticleId,
              authorId: null,
              valueKey,
              observationId,
            })
          } else {
            yield* runtime.append(
              WikiDepots.HeightClaim,
              {
                claimId,
                articleId: op.articleId as ArticleId,
                minimumCm: op.minCm,
                maximumCm: maxCm,
                provenance: { _tag: "CONTRIBUTOR", personId: op.authorId as PersonId },
                context: null,
              },
              { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
            )
            heightClaims.push({
              claimId,
              articleId: op.articleId as ArticleId,
              authorId: op.authorId as PersonId,
              valueKey: null,
              observationId: null,
            })
          }
          break
        }
        case "ReportClaim": {
          if (heightClaims.length === 0) break
          const claim = heightClaims[op.claimIndex % heightClaims.length]
          if (claim === undefined) break
          const reportId = `rep-${i}` as ReportId
          const target =
            claim.valueKey !== null && claim.observationId !== null
              ? ({
                  _tag: "OBSERVATION_VALUE",
                  observationId: claim.observationId,
                  property: "height",
                  valueKey: claim.valueKey,
                } as const)
              : ({ _tag: "CLAIM", claimId: claim.claimId } as const)
          const tKey = claim.valueKey !== null ? `obs:${claim.valueKey}` : `claim:${claim.claimId}`
          openReportsByTarget.set(tKey, [...(openReportsByTarget.get(tKey) ?? []), reportId])
          yield* runtime.append(
            WikiDepots.ClaimReported,
            {
              reportId,
              articleId: claim.articleId,
              target,
              reason: op.reason,
              note: null,
              reporterId: op.reporterId as PersonId,
              reportedAt: nowUtc,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
          )
          break
        }
        case "SettleClaim": {
          if (heightClaims.length === 0) break
          const claim = heightClaims[op.claimIndex % heightClaims.length]
          if (claim === undefined) break
          const tKey = claim.valueKey !== null ? `obs:${claim.valueKey}` : `claim:${claim.claimId}`
          const repIds = openReportsByTarget.get(tKey) ?? []
          if (repIds.length === 0) break
          const target =
            claim.valueKey !== null && claim.observationId !== null
              ? ({
                  _tag: "OBSERVATION_VALUE",
                  observationId: claim.observationId,
                  property: "height",
                  valueKey: claim.valueKey,
                } as const)
              : ({ _tag: "CLAIM", claimId: claim.claimId } as const)
          openReportsByTarget.set(tKey, [])
          yield* runtime.append(
            WikiDepots.ClaimReportSettled,
            {
              reportIds: repIds,
              target,
              verdict: op.verdict,
              note: op.verdict === "KEEP_WITH_WARNING" ? "caution" : null,
              authorIds: claim.authorId !== null ? [claim.authorId] : [],
              settledByPersonId: "founder" as PersonId,
              settledAt: nowUtc,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
          )
          break
        }
        case "WikidataIdClaim": {
          const claimId = `wd-${i}` as ClaimId
          wdClaimIds.push(claimId)
          yield* runtime.append(
            WikiDepots.WikidataIdClaim,
            {
              claimId,
              articleId: op.articleId as ArticleId,
              wikidataId: op.wikidataId as WikidataId,
              provenance: { _tag: "CONTRIBUTOR", personId: op.authorId as PersonId },
              claimedAt: nowUtc,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
          )
          break
        }
        case "EvaluateWikidataClaim": {
          if (wdClaimIds.length === 0) break
          const claimId = wdClaimIds[op.claimIndex % wdClaimIds.length]
          if (claimId === undefined) break
          yield* runtime.append(
            WikiDepots.ClaimEvaluated,
            {
              evaluationId: `ev-${i}` as EvaluationId,
              claimId,
              status: op.status,
              evaluatedByPersonId: "founder" as PersonId,
              evaluatedAt: nowUtc,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
          )
          break
        }
        case "GbifIdClaim": {
          yield* runtime.append(
            WikiDepots.GbifTaxonIdClaim,
            {
              claimId: `gb-${i}` as ClaimId,
              articleId: op.articleId as ArticleId,
              taxonId: op.taxonId as GbifTaxonId,
              checklistKey: DEFAULT_GBIF_CHECKLIST_KEY,
              provenance: { _tag: "CONTRIBUTOR", personId: op.authorId as PersonId },
              claimedAt: nowUtc,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestamp: nowUtc },
          )
          break
        }
      }
    }
  })
}

function normalizeSnapshot(snap: {
  readonly pstates: ReadonlyMap<string, ReadonlyMap<string, string>>
  readonly tables: ReadonlyMap<string, ReadonlyMap<string, { readonly valueJson: string }>>
}) {
  const kv: Record<string, Record<string, string>> = {}
  for (const name of [...snap.pstates.keys()].sort()) {
    const table = snap.pstates.get(name)
    if (table === undefined || table.size === 0) continue
    const entries: Record<string, string> = {}
    for (const key of [...table.keys()].sort()) {
      const value = table.get(key)
      if (value !== undefined) entries[key] = value
    }
    kv[name] = entries
  }
  const tables: Record<string, Record<string, string>> = {}
  for (const name of [...snap.tables.keys()].sort()) {
    const table = snap.tables.get(name)
    if (table === undefined || table.size === 0) continue
    const entries: Record<string, string> = {}
    for (const key of [...table.keys()].sort()) {
      const row = table.get(key)
      if (row !== undefined) entries[key] = row.valueJson
    }
    tables[name] = entries
  }
  return { kv, tables }
}

describe("Property-Based Testing (@effect/vitest + Effect Schema Arbitraries)", () => {
  it.prop(
    "Path navigators satisfy identity, put-get, put-put, and composition laws",
    { obj: SampleObjSchema, nextCount: Schema.Int },
    ({ obj, nextCount }) => {
      const countPath = Path.compose(
        Path.field<typeof obj, "nested">("nested"),
        Path.field<(typeof obj)["nested"], "count">("count"),
      )
      expect(countPath.transform(obj, (x) => x)).toEqual(obj)
      const updated = countPath.transform(obj, () => nextCount)
      expect(countPath.select(updated)).toEqual([nextCount])
      const updatedTwice = countPath.transform(updated, () => nextCount + 1)
      expect(countPath.select(updatedTwice)).toEqual([nextCount + 1])

      const itemsPath = Path.compose(
        Path.field<typeof obj, "nested">("nested"),
        Path.compose(
          Path.field<(typeof obj)["nested"], "items">("items"),
          Path.arrayAll<number>(),
        ),
      )
      const doubled = itemsPath.transform(obj, (n) => n * 2)
      expect(itemsPath.select(doubled)).toEqual(obj.nested.items.map((n) => n * 2))
    },
    { arbitrary: { runs: 80 } },
  )

  it.effect.prop(
    "Replay Equivalence & Crash/Batch-Size Invariance: random batch sizes + pre-commit crashes always match single-pass replay",
    { ops: WikiOpsArray, batchSizes: BatchSizesArray, crashFlags: CrashFlagsArray },
    ({ ops, batchSizes, crashFlags }) =>
      Effect.gen(function* () {
        const mod = yield* WikiModuleEffect
        let stepIdx = 0
        let crashNext = false

        const storageA = makeMemoryStorage({
          shouldFailBeforeCommit: () => {
            if (crashNext) {
              crashNext = false
              return "pbt injected crash"
            }
            return undefined
          },
        })
        const runtimeA = yield* makeRamaRuntime(mod, storageA)
        yield* appendGeneratedOps(runtimeA, ops)

        const latest = yield* storageA.getLatestDepotOffset()
        while ((yield* storageA.getCommittedOffset()) < latest) {
          const batchSize = batchSizes[stepIdx % batchSizes.length] ?? 2
          const shouldCrash = crashFlags[stepIdx % crashFlags.length] ?? false
          stepIdx += 1
          if (shouldCrash) {
            crashNext = true
            yield* runtimeA.processMicrobatch(batchSize).pipe(Effect.result)
          }
          yield* runtimeA.processMicrobatch(batchSize)
          yield* assertAllInvariants(runtimeA, { seed: 0, step: stepIdx, trace: [] })
        }

        const runtimeB = yield* makeRamaRuntime(mod, makeMemoryStorage())
        yield* appendGeneratedOps(runtimeB, ops)
        yield* runtimeB.drain(1000)

        const snapA = yield* runtimeA.snapshot()
        const snapB = yield* runtimeB.snapshot()
        expect(snapA.committedOffset).toBe(snapB.committedOffset)
        expect(normalizeSnapshot(snapA)).toEqual(normalizeSnapshot(snapB))

        const rebuilt = yield* runtimeA.rebuild({ batchSize: 3 })
        expect(rebuilt.matchesPreviousSnapshot).toBe(true)
      }),
    { arbitrary: { runs: 40 } },
  )

  it.effect.prop(
    "Backend Equivalence: Turso/SQLite hybrid storage and In-Memory storage produce identical PStates & Tables",
    { ops: WikiOpsArray, batchSize: SingleBatchSize },
    ({ ops, batchSize }) =>
      Effect.gen(function* () {
        const mod = yield* WikiModuleEffect
        const memRuntime = yield* makeRamaRuntime(mod, makeMemoryStorage())
        yield* appendGeneratedOps(memRuntime, ops)
        yield* memRuntime.drain(batchSize)
        const memSnap = yield* memRuntime.snapshot()

        const tursoSnap = yield* Effect.scoped(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient
            const storage = makeTursoStorage(sql, "pbt-equiv")
            const runtime = yield* makeRamaRuntime(mod, storage)
            yield* appendGeneratedOps(runtime, ops)
            yield* runtime.drain(batchSize)
            yield* assertAllInvariants(runtime, { seed: 0, step: 0, trace: [] })
            return yield* runtime.snapshot()
          }).pipe(Effect.provide(makeTursoSqlLayer(":memory:"))),
        )

        expect(tursoSnap.committedOffset).toBe(memSnap.committedOffset)
        expect(normalizeSnapshot(tursoSnap)).toEqual(normalizeSnapshot(memSnap))
      }),
    { arbitrary: { runs: 12 } },
  )

  it.effect.prop(
    "Standing & Evidence Lossless Reversibility: blocking and unblocking restores exact prior height summaries",
    { claims: ReversibleClaimsSchema },
    ({ claims }) =>
      Effect.gen(function* () {
        const mod = yield* WikiModuleEffect
        const runtime = yield* makeRamaRuntime(mod, makeMemoryStorage())

        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "alice" as PersonId, signedUpAt: utcMs(1_000), bootstrapVouched: true },
          { commandId: "boot-alice" },
        )
        for (const [idx, c] of claims.entries()) {
          yield* runtime.append(
            WikiDepots.HeightClaim,
            {
              claimId: `c-${idx}` as ClaimId,
              articleId: c.articleId as ArticleId,
              minimumCm: c.minCm,
              maximumCm: c.minCm + c.deltaCm,
              provenance: { _tag: "CONTRIBUTOR", personId: "alice" as PersonId },
              context: null,
            },
            { commandId: `cmd-c-${idx}` },
          )
        }

        const beforeBlock = yield* runtime.readAll(WikiPStates.HeightSummariesByArticleId)

        yield* runtime.append(
          WikiDepots.PersonStandingDecided,
          {
            personId: "alice" as PersonId,
            decision: "BLOCK",
            settlesReportIds: [],
            reason: "temp block",
            decidedByPersonId: "mod" as PersonId,
            decidedAt: utcMs(5_000),
          },
          { commandId: "blk" },
        )
        expect((yield* runtime.readAll(WikiPStates.HeightSummariesByArticleId)).size).toBe(0)

        yield* runtime.append(
          WikiDepots.PersonStandingDecided,
          {
            personId: "alice" as PersonId,
            decision: "UNBLOCK",
            settlesReportIds: [],
            reason: "restored",
            decidedByPersonId: "mod" as PersonId,
            decidedAt: utcMs(6_000),
          },
          { commandId: "unblk" },
        )
        const afterUnblock = yield* runtime.readAll(WikiPStates.HeightSummariesByArticleId)
        expect([...afterUnblock.entries()]).toEqual([...beforeBlock.entries()])
      }),
    { arbitrary: { runs: 25 } },
  )
})
