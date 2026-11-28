import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import * as fc from "fast-check"
import { describe, expect, it } from "vitest"

import {
  Path,
  type RamaRuntime,
  createRamaRuntime,
  makeMemoryStorage,
  makeTursoSqlLayer,
  makeTursoStorage,
} from "../src/rama/index.js"
import { assertAllInvariants } from "../src/simulation/simulator.js"
import {
  type ClaimReportReason,
  DEFAULT_GBIF_CHECKLIST_KEY,
  WikiDepots,
  WikiPStates,
  createWikiModule,
} from "../src/wiki/index.js"

// ─── Arbitrary Wiki Event Trace Generator ─────────────────────────────────────

type GeneratedWikiOp =
  | { readonly _tag: "Vouch"; readonly voucherId: string; readonly targetId: string }
  | { readonly _tag: "WithdrawVouch"; readonly voucherId: string; readonly targetId: string }
  | {
      readonly _tag: "StandingDecision"
      readonly personId: string
      readonly decision: "BLOCK" | "UNBLOCK" | "REVOKE_VOUCHES"
    }
  | {
      readonly _tag: "HeightClaim"
      readonly articleId: string
      readonly authorId: string | null // null => EXTERNAL_PROVIDER
      readonly minCm: number
      readonly maxCm: number
    }
  | {
      readonly _tag: "ReportClaim"
      readonly claimIndex: number
      readonly reporterId: string
      readonly reason: ClaimReportReason
    }
  | {
      readonly _tag: "SettleClaim"
      readonly claimIndex: number
      readonly verdict: "CENSOR" | "KEEP" | "KEEP_WITH_WARNING"
    }
  | {
      readonly _tag: "WikidataIdClaim"
      readonly articleId: string
      readonly wikidataId: string
      readonly authorId: string
    }
  | {
      readonly _tag: "EvaluateWikidataClaim"
      readonly claimIndex: number
      readonly status: "APPROVED" | "REJECTED"
    }
  | {
      readonly _tag: "GbifIdClaim"
      readonly articleId: string
      readonly taxonId: string
      readonly authorId: string
    }

const personArb = fc.constantFrom("founder", "alice", "bob", "carol")
const nonFounderArb = fc.constantFrom("alice", "bob", "carol")
const articleArb = fc.constantFrom("a1", "a2", "a3")
const reasonArb = fc.constantFrom<ClaimReportReason>(
  "SPAM",
  "ABUSIVE",
  "FALSE",
  "DANGEROUS",
  "MISTAKEN",
  "OFF_TOPIC",
  "WRONG_ENTITY",
)

const wikiOpArb: fc.Arbitrary<GeneratedWikiOp> = fc.oneof(
  fc.record({
    _tag: fc.constant("Vouch" as const),
    voucherId: personArb,
    targetId: nonFounderArb,
  }),
  fc.record({
    _tag: fc.constant("WithdrawVouch" as const),
    voucherId: personArb,
    targetId: nonFounderArb,
  }),
  fc.record({
    _tag: fc.constant("StandingDecision" as const),
    personId: nonFounderArb,
    decision: fc.constantFrom("BLOCK" as const, "UNBLOCK" as const, "REVOKE_VOUCHES" as const),
  }),
  fc
    .record({
      articleId: articleArb,
      authorId: fc.option(personArb, { nil: null }),
      minCm: fc.integer({ min: 5, max: 200 }),
      deltaCm: fc.integer({ min: 0, max: 200 }),
    })
    .map(({ articleId, authorId, minCm, deltaCm }) => ({
      _tag: "HeightClaim" as const,
      articleId,
      authorId,
      minCm,
      maxCm: minCm + deltaCm,
    })),
  fc.record({
    _tag: fc.constant("ReportClaim" as const),
    claimIndex: fc.integer({ min: 0, max: 15 }),
    reporterId: personArb,
    reason: reasonArb,
  }),
  fc.record({
    _tag: fc.constant("SettleClaim" as const),
    claimIndex: fc.integer({ min: 0, max: 15 }),
    verdict: fc.constantFrom("CENSOR" as const, "KEEP" as const, "KEEP_WITH_WARNING" as const),
  }),
  fc.record({
    _tag: fc.constant("WikidataIdClaim" as const),
    articleId: articleArb,
    wikidataId: fc.constantFrom("Q1", "Q2"),
    authorId: personArb,
  }),
  fc.record({
    _tag: fc.constant("EvaluateWikidataClaim" as const),
    claimIndex: fc.integer({ min: 0, max: 10 }),
    status: fc.constantFrom("APPROVED" as const, "REJECTED" as const),
  }),
  fc.record({
    _tag: fc.constant("GbifIdClaim" as const),
    articleId: articleArb,
    taxonId: fc.constantFrom("T1", "T2"),
    authorId: personArb,
  }),
)

function appendGeneratedOps(runtime: RamaRuntime, ops: readonly GeneratedWikiOp[]) {
  return Effect.gen(function* () {
    let ts = 1_000_000
    for (const p of ["founder", "alice", "bob", "carol"]) {
      yield* runtime.append(
        WikiDepots.PersonSignedUp,
        { personId: p, signedUpAtMs: ts, bootstrapVouched: p === "founder" },
        { commandId: `boot-${p}`, ackLevel: "appendAck", timestampMs: ts },
      )
    }

    const heightClaims: {
      claimId: string
      articleId: string
      authorId: string | null
      valueKey: string | null
      observationId: string | null
    }[] = []
    const wdClaimIds: string[] = []
    const openReportsByTarget = new Map<string, string[]>()

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i]
      if (op === undefined) continue
      ts += 1_000

      switch (op._tag) {
        case "Vouch": {
          if (op.voucherId !== op.targetId) {
            yield* runtime.append(
              WikiDepots.PersonVouched,
              {
                voucherId: op.voucherId,
                vouchedPersonId: op.targetId,
                reason: "pbt vouch",
                vouchedAtMs: ts,
              },
              { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
            )
          }
          break
        }
        case "WithdrawVouch": {
          yield* runtime.append(
            WikiDepots.VouchWithdrawn,
            {
              voucherId: op.voucherId,
              vouchedPersonId: op.targetId,
              reason: "pbt withdraw",
              withdrawnAtMs: ts,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
          )
          break
        }
        case "StandingDecision": {
          yield* runtime.append(
            WikiDepots.PersonStandingDecided,
            {
              personId: op.personId,
              decision: op.decision,
              settlesReportIds: [],
              reason: `pbt ${op.decision}`,
              decidedByPersonId: "founder",
              decidedAtMs: ts,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
          )
          break
        }
        case "HeightClaim": {
          const claimId = `hc-${i}`
          if (op.authorId === null) {
            const observationId = `obs-${i}`
            const valueKey = `Ext/${op.articleId}/height/${op.minCm}-${op.maxCm}`
            yield* runtime.append(
              WikiDepots.HeightClaim,
              {
                claimId,
                articleId: op.articleId,
                minimumCm: op.minCm,
                maximumCm: op.maxCm,
                provenance: {
                  _tag: "EXTERNAL_PROVIDER",
                  provider: "Ext",
                  observationId,
                  valueKey,
                },
                context: null,
              },
              { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
            )
            heightClaims.push({
              claimId,
              articleId: op.articleId,
              authorId: null,
              valueKey,
              observationId,
            })
          } else {
            yield* runtime.append(
              WikiDepots.HeightClaim,
              {
                claimId,
                articleId: op.articleId,
                minimumCm: op.minCm,
                maximumCm: op.maxCm,
                provenance: { _tag: "CONTRIBUTOR", personId: op.authorId },
                context: null,
              },
              { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
            )
            heightClaims.push({
              claimId,
              articleId: op.articleId,
              authorId: op.authorId,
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
          const reportId = `rep-${i}`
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
              reporterId: op.reporterId,
              reportedAtMs: ts,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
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
              settledByPersonId: "founder",
              settledAtMs: ts,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
          )
          break
        }
        case "WikidataIdClaim": {
          const claimId = `wd-${i}`
          wdClaimIds.push(claimId)
          yield* runtime.append(
            WikiDepots.WikidataIdClaim,
            {
              claimId,
              articleId: op.articleId,
              wikidataId: op.wikidataId,
              provenance: { _tag: "CONTRIBUTOR", personId: op.authorId },
              claimedAtMs: ts,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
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
              evaluationId: `ev-${i}`,
              claimId,
              status: op.status,
              evaluatedByPersonId: "founder",
              evaluatedAtMs: ts,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
          )
          break
        }
        case "GbifIdClaim": {
          yield* runtime.append(
            WikiDepots.GbifTaxonIdClaim,
            {
              claimId: `gb-${i}`,
              articleId: op.articleId,
              taxonId: op.taxonId,
              checklistKey: DEFAULT_GBIF_CHECKLIST_KEY,
              provenance: { _tag: "CONTRIBUTOR", personId: op.authorId },
              claimedAtMs: ts,
            },
            { commandId: `op-${i}`, ackLevel: "appendAck", timestampMs: ts },
          )
          break
        }
      }
    }
  })
}

function normalizeSnapshot(pstates: ReadonlyMap<string, ReadonlyMap<string, string>>) {
  const result: Record<string, Record<string, string>> = {}
  for (const name of [...pstates.keys()].sort()) {
    const table = pstates.get(name)
    if (table === undefined || table.size === 0) continue
    const entries: Record<string, string> = {}
    for (const key of [...table.keys()].sort()) {
      const value = table.get(key)
      if (value !== undefined) entries[key] = value
    }
    result[name] = entries
  }
  return result
}

describe("Property-Based Testing (fast-check)", () => {
  it("Path navigators satisfy identity, get-put, put-get, and composition laws", () => {
    type SampleObj = {
      readonly name: string
      readonly nested: { readonly count: number; readonly items: readonly number[] }
    }
    const objArb: fc.Arbitrary<SampleObj> = fc.record({
      name: fc.string(),
      nested: fc.record({ count: fc.integer(), items: fc.array(fc.integer(), { maxLength: 6 }) }),
    })

    fc.assert(
      fc.property(objArb, fc.integer(), (obj, nextCount) => {
        const countPath = Path.compose(
          Path.field<SampleObj, "nested">("nested"),
          Path.field<SampleObj["nested"], "count">("count"),
        )
        // Identity law
        expect(countPath.transform(obj, (x) => x)).toEqual(obj)
        // Put-Get law
        const updated = countPath.transform(obj, () => nextCount)
        expect(countPath.select(updated)).toEqual([nextCount])
        // Put-Put law
        const updatedTwice = countPath.transform(updated, () => nextCount + 1)
        expect(countPath.select(updatedTwice)).toEqual([nextCount + 1])
        // Composition with arrayAll
        const itemsPath = Path.compose(
          Path.field<SampleObj, "nested">("nested"),
          Path.compose(Path.field<SampleObj["nested"], "items">("items"), Path.arrayAll<number>()),
        )
        const doubled = itemsPath.transform(obj, (n) => n * 2)
        expect(itemsPath.select(doubled)).toEqual(obj.nested.items.map((n) => n * 2))
      }),
      { numRuns: 100 },
    )
  })

  it("Replay Equivalence & Crash/Batch-Size Invariance: arbitrary batch sizes + injected pre-commit crashes always match clean single-pass replay", async () => {
    const wiki = createWikiModule()
    const mod = await Effect.runPromise(wiki.moduleEffect)

    await fc.assert(
      fc.asyncProperty(
        fc.array(wikiOpArb, { minLength: 5, maxLength: 35 }),
        fc.array(fc.integer({ min: 1, max: 7 }), { minLength: 3, maxLength: 20 }),
        fc.array(fc.boolean(), { minLength: 3, maxLength: 20 }),
        async (ops, batchSizes, crashFlags) => {
          // Run A: incremental with random batch sizes AND injected pre-commit crashes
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
          const runtimeA = await Effect.runPromise(createRamaRuntime(mod, storageA))
          await Effect.runPromise(appendGeneratedOps(runtimeA, ops))

          const latest = await Effect.runPromise(storageA.getLatestDepotOffset())
          while ((await Effect.runPromise(storageA.getCommittedOffset())) < latest) {
            const batchSize = batchSizes[stepIdx % batchSizes.length] ?? 2
            const shouldCrash = crashFlags[stepIdx % crashFlags.length] ?? false
            stepIdx += 1
            if (shouldCrash) {
              crashNext = true
              await Effect.runPromise(runtimeA.processMicrobatch(batchSize).pipe(Effect.result))
            }
            await Effect.runPromise(runtimeA.processMicrobatch(batchSize))
            await Effect.runPromise(
              assertAllInvariants(runtimeA, { seed: 0, step: stepIdx, trace: [] }),
            )
          }

          // Run B: single clean pass (batchSize = 1000) with zero crashes
          const runtimeB = await Effect.runPromise(createRamaRuntime(mod, makeMemoryStorage()))
          await Effect.runPromise(appendGeneratedOps(runtimeB, ops))
          await Effect.runPromise(runtimeB.drain(1000))

          const snapA = await Effect.runPromise(runtimeA.snapshot())
          const snapB = await Effect.runPromise(runtimeB.snapshot())
          expect(snapA.committedOffset).toBe(snapB.committedOffset)
          expect(normalizeSnapshot(snapA.pstates)).toEqual(normalizeSnapshot(snapB.pstates))

          // Rebuild on runtimeA must also match!
          const rebuilt = await Effect.runPromise(runtimeA.rebuild(3))
          expect(rebuilt.matchesPreviousSnapshot).toBe(true)
        },
      ),
      { numRuns: 100 },
    )
  })

  it("Backend Equivalence: Turso/SQLite storage and In-Memory storage produce identical PStates for arbitrary Wiki event logs", async () => {
    const wiki = createWikiModule()
    const mod = await Effect.runPromise(wiki.moduleEffect)

    await fc.assert(
      fc.asyncProperty(
        fc.array(wikiOpArb, { minLength: 5, maxLength: 25 }),
        fc.integer({ min: 1, max: 6 }),
        async (ops, batchSize) => {
          const memRuntime = await Effect.runPromise(createRamaRuntime(mod, makeMemoryStorage()))
          await Effect.runPromise(appendGeneratedOps(memRuntime, ops))
          await Effect.runPromise(memRuntime.drain(batchSize))
          const memSnap = await Effect.runPromise(memRuntime.snapshot())

          const tursoSnap = await Effect.runPromise(
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient
              const storage = makeTursoStorage(sql, "pbt-equiv")
              const runtime = yield* createRamaRuntime(mod, storage)
              yield* appendGeneratedOps(runtime, ops)
              yield* runtime.drain(batchSize)
              yield* assertAllInvariants(runtime, { seed: 0, step: 0, trace: [] })
              return yield* runtime.snapshot()
            }).pipe(Effect.provide(makeTursoSqlLayer(":memory:"))),
          )

          expect(tursoSnap.committedOffset).toBe(memSnap.committedOffset)
          expect(normalizeSnapshot(tursoSnap.pstates)).toEqual(normalizeSnapshot(memSnap.pstates))
        },
      ),
      { numRuns: 15 },
    )
  })

  it("Standing & Evidence Lossless Reversibility: blocking and unblocking any contributor restores exact prior height summary", async () => {
    const wiki = createWikiModule()
    const mod = await Effect.runPromise(wiki.moduleEffect)

    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            articleId: articleArb,
            minCm: fc.integer({ min: 10, max: 150 }),
            span: fc.integer({ min: 0, max: 150 }),
          }),
          { minLength: 1, maxLength: 10 },
        ),
        async (claims) => {
          const runtime = await Effect.runPromise(createRamaRuntime(mod, makeMemoryStorage()))
          await Effect.runPromise(
            Effect.gen(function* () {
              yield* runtime.append(
                WikiDepots.PersonSignedUp,
                { personId: "alice", signedUpAtMs: 1_000, bootstrapVouched: true },
                { commandId: "boot-alice" },
              )
              for (const [idx, c] of claims.entries()) {
                yield* runtime.append(
                  WikiDepots.HeightClaim,
                  {
                    claimId: `c-${idx}`,
                    articleId: c.articleId,
                    minimumCm: c.minCm,
                    maximumCm: c.minCm + c.span,
                    provenance: { _tag: "CONTRIBUTOR", personId: "alice" },
                    context: null,
                  },
                  { commandId: `cmd-c-${idx}` },
                )
              }

              const beforeBlock = yield* runtime.readAll(WikiPStates.HeightSummariesByArticleId)

              yield* runtime.append(
                WikiDepots.PersonStandingDecided,
                {
                  personId: "alice",
                  decision: "BLOCK",
                  settlesReportIds: [],
                  reason: "temp block",
                  decidedByPersonId: "mod",
                  decidedAtMs: 5_000,
                },
                { commandId: "blk" },
              )
              const whileBlocked = yield* runtime.readAll(WikiPStates.HeightSummariesByArticleId)
              expect(whileBlocked.size).toBe(0)

              yield* runtime.append(
                WikiDepots.PersonStandingDecided,
                {
                  personId: "alice",
                  decision: "UNBLOCK",
                  settlesReportIds: [],
                  reason: "restored",
                  decidedByPersonId: "mod",
                  decidedAtMs: 6_000,
                },
                { commandId: "unblk" },
              )
              const afterUnblock = yield* runtime.readAll(WikiPStates.HeightSummariesByArticleId)
              expect([...afterUnblock.entries()]).toEqual([...beforeBlock.entries()])
            }),
          )
        },
      ),
      { numRuns: 30 },
    )
  })
})
