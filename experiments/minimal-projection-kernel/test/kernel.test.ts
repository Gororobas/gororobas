import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, Fiber, Layer, Option, Schema, SubscriptionRef } from "effect"
import { SqlClient } from "effect/sql"
import { WorkflowEngine } from "effect/workflow"
import { LoroDoc } from "loro-crdt"

import {
  CommandIdConflictError,
  CommandRejectedError,
  DagValidationError,
  defineDepot,
  defineSqlProjection,
  defineStage,
  makeProjectionKernel,
  validateStageDag,
} from "../src/kernel.js"
import {
  ArticleId,
  ArticleNameClaimDepot,
  ClaimId,
  ClaimReportedDepot,
  ClaimReportSettledDepot,
  getClaimVisibility,
  getHeightSummary,
  getPersonStanding,
  HeightClaimDepot,
  LoroDocSnapshotRecordedDepot,
  makeFetchWikidataWorkflowLayer,
  makeWikiKernelConfig,
  makeWikiTursoLayer,
  PersonId,
  PersonSignedUpDepot,
  PersonStandingDecidedDepot,
  PersonVouchedDepot,
  queryModerationQueue,
  ReportId,
  searchArticlesFts,
  vouchForPerson,
  VouchWithdrawnDepot,
  WikiArticleSearchTable,
  WikidataGateway,
  WikidataId,
  WikidataIdClaimDepot,
  WikiModerationQueueTable,
} from "../src/wiki-slice.js"

const person = (id: string) => Schema.decodeSync(PersonId)(id)
const article = (id: string) => Schema.decodeSync(ArticleId)(id)
const claim = (id: string) => Schema.decodeSync(ClaimId)(id)
const report = (id: string) => Schema.decodeSync(ReportId)(id)
const wikidata = (id: string) => Schema.decodeSync(WikidataId)(id)
const utc = (ms: number) => DateTime.makeUnsafe(ms)

describe("Minimal Projection Kernel", () => {
  it.effect("rejects DAG cycles, multi-writer tables, and view stages with inputDepots", () =>
    Effect.gen(function* () {
      const tA = defineSqlProjection({ name: "table_a", createTableSql: (t) => `CREATE TABLE ${t} (id TEXT PRIMARY KEY)` })
      const tB = defineSqlProjection({ name: "table_b", createTableSql: (t) => `CREATE TABLE ${t} (id TEXT PRIMARY KEY)` })
      const dummyDepot = defineDepot({ name: "Dummy", schema: Schema.Struct({ id: Schema.String }) })

      const cycleResult = yield* Effect.result(
        validateStageDag([
          defineStage({ id: "s1", kind: "fold", inputDepots: [dummyDepot], outputTables: [tA], upstreamStages: ["s2"], run: () => Effect.void }),
          defineStage({ id: "s2", kind: "fold", inputDepots: [dummyDepot], outputTables: [tB], upstreamStages: ["s1"], run: () => Effect.void }),
        ]),
      )
      expect(cycleResult._tag).toBe("Failure")
      if (cycleResult._tag === "Failure") {
        expect(cycleResult.failure).toBeInstanceOf(DagValidationError)
        expect(cycleResult.failure.errors.some((e) => e.includes("cycle"))).toBe(true)
      }

      const multiWriter = yield* Effect.result(
        validateStageDag([
          defineStage({ id: "w1", kind: "fold", inputDepots: [dummyDepot], outputTables: [tA], run: () => Effect.void }),
          defineStage({ id: "w2", kind: "fold", inputDepots: [dummyDepot], outputTables: [tA], run: () => Effect.void }),
        ]),
      )
      expect(multiWriter._tag).toBe("Failure")
      if (multiWriter._tag === "Failure") {
        expect(multiWriter.failure.errors.some((e) => e.includes("multiple writers"))).toBe(true)
      }

      const impureView = yield* Effect.result(
        validateStageDag([
          defineStage({ id: "v1", kind: "view", inputDepots: [dummyDepot], outputTables: [tA], run: () => Effect.void }),
        ]),
      )
      expect(impureView._tag).toBe("Failure")
      if (impureView._tag === "Failure") {
        expect(impureView.failure.errors.some((e) => e.includes("must not declare inputDepots"))).toBe(true)
      }
    }),
  )

  it.effect("enforces commandId idempotency, canonical conflict rejection, and W3C trace_context", () =>
    Effect.gen(function* () {
      const kernel = yield* makeProjectionKernel(makeWikiKernelConfig())
      const sql = yield* SqlClient.SqlClient
      const payload = { personId: person("p-alice"), signedUpAt: utc(1_700_000_000_000), bootstrapVouched: true }

      const first = yield* kernel
        .append(PersonSignedUpDepot, payload, { commandId: "cmd-signup-1", ack: "commit" })
        .pipe(Effect.withSpan("http.signup"))
      expect(first.deduplicated).toBe(false)
      expect(first.offset).toBe(1)

      // Exact retry with same commandId & canonical payload deduplicates cleanly.
      const retry = yield* kernel.append(PersonSignedUpDepot, payload, { commandId: "cmd-signup-1", ack: "append" })
      expect(retry.deduplicated).toBe(true)
      expect(retry.offset).toBe(first.offset)

      // Same commandId with a different payload is rejected with CommandIdConflictError.
      const conflict = yield* Effect.result(
        kernel.append(
          PersonSignedUpDepot,
          { personId: person("p-bob"), signedUpAt: utc(1_700_000_000_000) },
          { commandId: "cmd-signup-1" },
        ),
      )
      expect(conflict._tag).toBe("Failure")
      if (conflict._tag === "Failure") {
        expect(conflict.failure).toBeInstanceOf(CommandIdConflictError)
      }

      // W3C traceparent captured automatically from Effect span.
      const rows = yield* sql<{ traceContext: string | null }>`
        SELECT trace_context FROM kernel_events WHERE offset = ${first.offset}
      `
      expect(rows[0]?.traceContext).toMatch(/^00-[0-9a-f]+-[0-9a-f]+-01$/)
    }).pipe(Effect.provide(makeWikiTursoLayer(":memory:"))),
  )

  it.effect("upcasts V1 depot records through versioned upcaster chain into V2 schema", () =>
    Effect.gen(function* () {
      const kernel = yield* makeProjectionKernel(makeWikiKernelConfig())
      const sql = yield* SqlClient.SqlClient

      yield* kernel.append(
        PersonSignedUpDepot,
        { personId: person("p-root"), signedUpAt: utc(1_000), bootstrapVouched: true },
        { commandId: "u-1", ack: "commit" },
      )

      // Simulate a legacy V1 HeightClaim row persisted before `confidence` existed.
      const legacyV1Payload = JSON.stringify({
        articleId: "art-mango",
        authorId: "p-root",
        claimId: "c-legacy-1",
        claimedAt: 2_000,
        maxCm: 1500,
        minCm: 800,
      })
      yield* sql`
        INSERT INTO kernel_events (depot, schema_version, command_id, payload_json, trace_context, appended_at_ms)
        VALUES ('HeightClaim', 1, 'legacy-v1-cmd', ${legacyV1Payload}, NULL, 2000)
      `
      const processed = yield* kernel.catchUp()
      expect(processed).toBe(1)

      const evidenceRows = yield* sql<{ confidence: string; minCm: number; maxCm: number }>`
        SELECT confidence, min_cm, max_cm FROM wiki_height_evidence WHERE claim_id = 'c-legacy-1'
      `
      expect(evidenceRows[0]).toEqual({ confidence: "OBSERVED", minCm: 800, maxCm: 1500 })

      const summary = yield* getHeightSummary(article("art-mango"))
      expect(Option.getOrUndefined(summary)).toEqual({
        articleId: "art-mango",
        minCm: 800,
        maxCm: 1500,
        totalClaimCount: 1,
        visibleClaimCount: 1,
      })
    }).pipe(Effect.provide(makeWikiTursoLayer(":memory:"))),
  )

  it.effect("prevents TOCTOU race between concurrent BLOCK and guarded VouchForPerson", () =>
    Effect.gen(function* () {
      const kernel = yield* makeProjectionKernel(makeWikiKernelConfig())
      yield* kernel.append(
        PersonSignedUpDepot,
        { personId: person("p-voucher"), signedUpAt: utc(1_000), bootstrapVouched: true },
        { commandId: "t-1", ack: "commit" },
      )
      yield* kernel.append(
        PersonSignedUpDepot,
        { personId: person("p-newcomer"), signedUpAt: utc(1_100) },
        { commandId: "t-2", ack: "commit" },
      )

      // Race a BLOCK decision on voucher against a guarded VouchForPerson command.
      const blockFiber = yield* Effect.forkChild(
        kernel.append(
          PersonStandingDecidedDepot,
          { personId: person("p-voucher"), decision: "BLOCK", reason: "spam", decidedAt: utc(2_000) },
          { commandId: "t-block", ack: "commit" },
        ),
      )
      const vouchFiber = yield* Effect.forkChild(
        Effect.result(
          vouchForPerson(kernel, {
            voucherId: person("p-voucher"),
            vouchedPersonId: person("p-newcomer"),
            reason: "known farmer",
            commandId: "t-vouch",
            vouchedAt: utc(2_100),
          }),
        ),
      )

      yield* Fiber.join(blockFiber)
      const vouchOutcome = yield* Fiber.join(vouchFiber)
      yield* kernel.catchUp()

      // Either the guarded command ran second and was rejected, OR it ran first and the subsequent
      // BLOCK retracted the voucher's standing so newcomer is NOT vouched!
      const newcomer = Option.getOrThrow(yield* getPersonStanding(person("p-newcomer")))
      const voucher = Option.getOrThrow(yield* getPersonStanding(person("p-voucher")))
      expect(voucher.standing).toBe("BLOCKED")
      expect(newcomer.standing).toBe("NEWCOMER")

      // A subsequent vouch attempt by the now-blocked voucher MUST always reject.
      const afterBlock = yield* Effect.result(
        vouchForPerson(kernel, {
          voucherId: person("p-voucher"),
          vouchedPersonId: person("p-newcomer"),
          reason: "retry",
          commandId: "t-vouch-2",
          vouchedAt: utc(3_000),
        }),
      )
      expect(afterBlock._tag).toBe("Failure")
      if (afterBlock._tag === "Failure") {
        expect(afterBlock.failure).toBeInstanceOf(CommandRejectedError)
      }
      // Keep vouchOutcome referenced for type hygiene.
      expect(vouchOutcome._tag === "Success" || vouchOutcome._tag === "Failure").toBe(true)
    }).pipe(Effect.provide(makeWikiTursoLayer(":memory:"))),
  )

  it.effect("dispatches effect/workflow via transactional outbox and suppresses outbox during rebuild", () =>
    Effect.gen(function* () {
      const kernel = yield* makeProjectionKernel(makeWikiKernelConfig())
      let fetchCalls = 0
      const gatewayLayer = Layer.succeed(WikidataGateway, {
        fetchEntity: (id) =>
          Effect.sync(() => {
            fetchCalls += 1
            return { scientificName: `Mangifera indica (${id})`, englishLabel: "Mango" }
          }),
      })
      const workflowRuntime = makeFetchWikidataWorkflowLayer(kernel).pipe(
        Layer.provide(gatewayLayer),
        Layer.provideMerge(WorkflowEngine.layerMemory),
      )

      yield* kernel.append(
        PersonSignedUpDepot,
        { personId: person("p-editor"), signedUpAt: utc(1_000), bootstrapVouched: true },
        { commandId: "wf-1", ack: "commit" },
      )
      yield* kernel.append(
        WikidataIdClaimDepot,
        {
          claimId: claim("c-wd-1"),
          articleId: article("art-mango"),
          authorId: person("p-editor"),
          wikidataId: wikidata("Q3919027"),
          claimedAt: utc(2_000),
        },
        { commandId: "wf-2", ack: "commit" },
      )

      const pendingBefore = yield* kernel.listOutbox()
      expect(pendingBefore).toHaveLength(1)
      expect(pendingBefore[0]?.status).toBe("PENDING")

      // Drain outbox through real effect/workflow WorkflowEngine.
      const dispatched = yield* kernel.drainOutbox().pipe(Effect.provide(workflowRuntime))
      expect(dispatched).toBe(1)
      expect(fetchCalls).toBe(1)

      // Workflow appended WikidataRecordReceived back into the kernel!
      const sql = yield* SqlClient.SqlClient
      const wdRows = yield* sql<{ scientificName: string | null; englishLabel: string | null }>`
        SELECT scientific_name, english_label FROM wiki_wikidata_state WHERE article_id = 'art-mango'
      `
      expect(wdRows[0]).toEqual({
        scientificName: "Mangifera indica (Q3919027)",
        englishLabel: "Mango",
      })

      // Full rebuild MUST NOT enqueue duplicate outbox intents or re-trigger the workflow.
      const outboxCountBeforeRebuild = (yield* kernel.listOutbox()).length
      yield* kernel.rebuild()
      const outboxAfterRebuild = yield* kernel.listOutbox()
      expect(outboxAfterRebuild).toHaveLength(outboxCountBeforeRebuild)
      expect(outboxAfterRebuild.every((r) => r.status === "COMPLETED")).toBe(true)
      const dispatchedAfterRebuild = yield* kernel.drainOutbox().pipe(Effect.provide(workflowRuntime))
      expect(dispatchedAfterRebuild).toBe(0)
      expect(fetchCalls).toBe(1)
    }).pipe(Effect.provide(makeWikiTursoLayer(":memory:"))),
  )

  it.effect("supports disk-backed generation-swapped rebuild, retained oldGen instant rollback, GC, and zero-replay pure-view rebuild", () =>
    Effect.gen(function* () {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mpk-test-"))
      const dbFile = path.join(tmpDir, "kernel.db")

      yield* Effect.ensuring(
        Effect.gen(function* () {
          const kernel = yield* makeProjectionKernel(makeWikiKernelConfig())
          const sql = yield* SqlClient.SqlClient

          yield* kernel.append(
            PersonSignedUpDepot,
            { personId: person("p-ana"), signedUpAt: utc(1_000), bootstrapVouched: true },
            { commandId: "d-1", ack: "commit" },
          )
          yield* kernel.append(
            PersonSignedUpDepot,
            { personId: person("p-new"), signedUpAt: utc(1_500) },
            { commandId: "d-2", ack: "commit" },
          )
          yield* kernel.append(
            HeightClaimDepot,
            {
              claimId: claim("c-h1"),
              articleId: article("art-cacao"),
              authorId: person("p-ana"),
              minCm: 400,
              maxCm: 800,
              confidence: "OBSERVED",
              claimedAt: utc(2_000),
            },
            { commandId: "d-3", ack: "commit" },
          )

          // Full disk rebuild -> generation 2, retaining generation 1.
          const rebuilt = yield* kernel.rebuild({ batchSize: 2 })
          expect(rebuilt.generation).toBe(2)
          expect(rebuilt.replayedEvents).toBe(3)

          const gensAfterRebuild = yield* kernel.generations()
          expect(gensAfterRebuild["wiki_height_summaries"]).toEqual({ activeGen: 2, previousGen: 1 })
          expect(Option.getOrThrow(yield* getHeightSummary(article("art-cacao"))).maxCm).toBe(800)

          // Instant rollback -> swaps back to generation 1 without replay!
          const rolledBack = yield* kernel.rollback()
          expect(rolledBack["wiki_height_summaries"]).toEqual({ activeGen: 1, previousGen: 2 })
          expect(Option.getOrThrow(yield* getHeightSummary(article("art-cacao"))).maxCm).toBe(800)

          // GC drops the inactive previous generation physical tables.
          const dropped = yield* kernel.gcOldGenerations()
          expect(dropped).toContain("wiki_height_summaries__g2")
          const gensAfterGc = yield* kernel.generations()
          expect(gensAfterGc["wiki_height_summaries"]).toEqual({ activeGen: 1, previousGen: null })

          // Zero-replay pure-view rebuild: bumps ONLY view table generations, reads 0 depot events!
          const queueGenBefore = (yield* kernel.generations())[WikiModerationQueueTable.name]!.activeGen
          const foldGenBefore = (yield* kernel.generations())["wiki_height_summaries"]!.activeGen

          // Corrupt the view table manually to prove rebuildViews genuinely recomputes from fold tables.
          const activeQueuePhysical = yield* kernel.activeTable(WikiModerationQueueTable)
          yield* sql`DELETE FROM ${sql.literal(activeQueuePhysical)}`
          expect(yield* queryModerationQueue({ limit: 10, offset: 0 })).toHaveLength(0)

          const viewRebuild = yield* kernel.rebuildViews(["view-moderation-queue"])
          expect(viewRebuild.depotRecordsRead).toBe(0)
          expect(viewRebuild.rebuiltStages).toEqual(["view-moderation-queue"])
          expect(viewRebuild.rebuiltTables).toEqual(["wiki_moderation_queue"])

          const gensAfterView = yield* kernel.generations()
          expect(gensAfterView[WikiModerationQueueTable.name]!.activeGen).toBe(queueGenBefore + 1)
          expect(gensAfterView["wiki_height_summaries"]!.activeGen).toBe(foldGenBefore)

          // Moderation queue is restored directly from wiki_person_standing without touching kernel_events!
          const restoredQueue = yield* queryModerationQueue({ limit: 10, offset: 0 })
          expect(restoredQueue).toHaveLength(1)
          expect(restoredQueue[0]?.itemKind).toBe("NEWCOMER")
        }).pipe(Effect.provide(makeWikiTursoLayer(dbFile))),
        Effect.sync(() => fs.rmSync(tmpDir, { recursive: true, force: true })),
      )
    }),
  )

  it.effect("serves paginated priority-sorted ModerationQueue, Loro CRDT ingestion, Turso FTS search, and lossless O(affected) retraction", () =>
    Effect.gen(function* () {
      const kernel = yield* makeProjectionKernel(makeWikiKernelConfig())

      // 1. Seed root + vouched contributor + newcomer + reporter
      yield* kernel.append(
        PersonSignedUpDepot,
        { personId: person("p-root"), signedUpAt: utc(1_000), bootstrapVouched: true },
        { commandId: "s-1", ack: "commit" },
      )
      yield* kernel.append(
        PersonSignedUpDepot,
        { personId: person("p-maria"), signedUpAt: utc(1_100) },
        { commandId: "s-2", ack: "commit" },
      )
      yield* kernel.append(
        PersonSignedUpDepot,
        { personId: person("p-newcomer"), signedUpAt: utc(1_200) },
        { commandId: "s-3", ack: "commit" },
      )
      yield* vouchForPerson(kernel, {
        voucherId: person("p-root"),
        vouchedPersonId: person("p-maria"),
        reason: "agroforestry coordinator",
        commandId: "s-4",
        vouchedAt: utc(1_300),
      })

      // 2. Maria adds article names, height claims, and a real Loro CRDT rich-text snapshot!
      yield* kernel.append(
        ArticleNameClaimDepot,
        {
          claimId: claim("c-name-1"),
          articleId: article("art-feijao"),
          authorId: person("p-maria"),
          language: "pt",
          name: "Feijão Guandu",
          claimedAt: utc(2_000),
        },
        { commandId: "s-5", ack: "commit" },
      )
      yield* kernel.append(
        ArticleNameClaimDepot,
        {
          claimId: claim("c-name-2"),
          articleId: article("art-banana"),
          authorId: person("p-maria"),
          language: "pt",
          name: "Bananeira Prata",
          claimedAt: utc(2_100),
        },
        { commandId: "s-6", ack: "commit" },
      )

      const doc = new LoroDoc()
      const text = doc.getText("content")
      text.insert(0, "Planta fixadora de nitrogênio muito usada em sistemas agroflorestais sintrópicos.")
      doc.commit()
      const snapshotBytes = doc.export({ mode: "snapshot" })
      const frontier = JSON.stringify(doc.frontiers())

      yield* kernel.append(
        LoroDocSnapshotRecordedDepot,
        {
          articleId: article("art-feijao"),
          frontier,
          snapshotBase64: Buffer.from(snapshotBytes).toString("base64"),
          plainTextExtract: text.toString(),
          recordedById: person("p-maria"),
          recordedAt: utc(2_200),
        },
        { commandId: "s-7", ack: "commit" },
      )

      // 3. Real Turso FTS search: accent-folded partial title & Loro CRDT content!
      const titleHits = yield* searchArticlesFts(kernel, "feijao")
      expect(titleHits.map((h) => h.articleId)).toEqual(["art-feijao"])

      const contentHits = yield* searchArticlesFts(kernel, "agroflorestais")
      expect(contentHits.map((h) => h.articleId)).toEqual(["art-feijao"])

      // Verify FTS survives a zero-replay pure-view rebuild of wiki_article_search!
      const searchRebuild = yield* kernel.rebuildViews(["view-article-search"])
      expect(searchRebuild.depotRecordsRead).toBe(0)
      expect((yield* kernel.activeTable(WikiArticleSearchTable))).toBe("wiki_article_search__g2")
      expect((yield* searchArticlesFts(kernel, "nitrogenio")).map((h) => h.articleId)).toEqual(["art-feijao"])

      // 4. Height claim + conduct report + quality report -> paginated priority ModerationQueue
      yield* kernel.append(
        HeightClaimDepot,
        {
          claimId: claim("c-h-feijao"),
          articleId: article("art-feijao"),
          authorId: person("p-maria"),
          minCm: 150,
          maxCm: 350,
          confidence: "OBSERVED",
          claimedAt: utc(2_300),
        },
        { commandId: "s-8", ack: "commit" },
      )
      yield* kernel.append(
        ClaimReportedDepot,
        {
          reportId: report("r-qual"),
          targetKey: "claim:c-name-2",
          articleId: article("art-banana"),
          reporterId: person("p-root"),
          reason: "MISTAKEN",
          reportedAt: utc(2_400),
        },
        { commandId: "s-9", ack: "commit" },
      )
      yield* kernel.append(
        ClaimReportedDepot,
        {
          reportId: report("r-cond"),
          targetKey: "claim:c-h-feijao",
          articleId: article("art-feijao"),
          reporterId: person("p-root"),
          reason: "SPAM",
          reportedAt: utc(2_500),
        },
        { commandId: "s-10", ack: "commit" },
      )

      // Conduct hides immediately; quality stays visible.
      expect(Option.getOrThrow(yield* getClaimVisibility("claim:c-h-feijao")).visible).toBe(0)
      expect(Option.getOrThrow(yield* getClaimVisibility("claim:c-name-2")).visible).toBe(1)
      expect(Option.getOrThrow(yield* getHeightSummary(article("art-feijao"))).visibleClaimCount).toBe(0)

      // Paginated, priority-sorted SQL moderation queue: CONDUCT (100) > QUALITY (50) > NEWCOMER (10).
      const page1 = yield* queryModerationQueue({ limit: 2, offset: 0 })
      const page2 = yield* queryModerationQueue({ limit: 2, offset: 2 })
      expect(page1.map((i) => i.itemKind)).toEqual(["CONDUCT_REPORT", "QUALITY_REPORT"])
      expect(page2.map((i) => i.itemKind)).toEqual(["NEWCOMER"])

      // Filter by itemKind directly in SQL.
      const onlyQuality = yield* queryModerationQueue({ itemKind: "QUALITY_REPORT", limit: 10, offset: 0 })
      expect(onlyQuality).toHaveLength(1)

      // Settle conduct report as DISMISS -> height summary restores losslessly!
      yield* kernel.append(
        ClaimReportSettledDepot,
        {
          reportId: report("r-cond"),
          targetKey: "claim:c-h-feijao",
          articleId: article("art-feijao"),
          decision: "DISMISS",
          settledAt: utc(2_600),
        },
        { commandId: "s-11", ack: "commit" },
      )
      expect(Option.getOrThrow(yield* getHeightSummary(article("art-feijao"))).visibleClaimCount).toBe(1)

      // Vouch withdrawal retracts Maria's height claim, re-vouching restores it losslessly!
      yield* kernel.append(
        VouchWithdrawnDepot,
        {
          voucherId: person("p-root"),
          vouchedPersonId: person("p-maria"),
          reason: "paused",
          withdrawnAt: utc(2_700),
        },
        { commandId: "s-12", ack: "commit" },
      )
      const retracted = Option.getOrThrow(yield* getHeightSummary(article("art-feijao")))
      expect(retracted.totalClaimCount).toBe(1)
      expect(retracted.visibleClaimCount).toBe(0)
      expect(retracted.minCm).toBeNull()

      yield* kernel.append(
        PersonVouchedDepot,
        {
          voucherId: person("p-root"),
          vouchedPersonId: person("p-maria"),
          reason: "reinstated",
          vouchedAt: utc(2_800),
        },
        { commandId: "s-13", ack: "commit" },
      )
      const restored = Option.getOrThrow(yield* getHeightSummary(article("art-feijao")))
      expect(restored.visibleClaimCount).toBe(1)
      expect(restored.minCm).toBe(150)
      expect(restored.maxCm).toBe(350)

      // SubscriptionRef tracks committed offset accurately.
      expect(yield* SubscriptionRef.get(kernel.committedOffset)).toBe(13)
    }).pipe(Effect.provide(makeWikiTursoLayer(":memory:"))),
  )

  // Property-Based Replay Equivalence Test using @effect/vitest it.effect.prop + Effect Schemas!
  const StepAction = Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal("HeightClaim"),
      articleIdx: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
      authorIdx: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
      minCm: Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 200 })),
      deltaCm: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300 })),
    }),
    Schema.Struct({
      _tag: Schema.Literal("Vouch"),
      targetIdx: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 })),
    }),
    Schema.Struct({
      _tag: Schema.Literal("WithdrawVouch"),
      targetIdx: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 })),
    }),
    Schema.Struct({
      _tag: Schema.Literal("DecideStanding"),
      targetIdx: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 })),
      decision: Schema.Literals(["BLOCK", "UNBLOCK"]),
    }),
  ])

  it.effect.prop(
    "incremental microbatches match full generation-swapped replay for arbitrary event sequences",
    {
      steps: Schema.Array(StepAction).check(Schema.isMinLength(1), Schema.isMaxLength(15)),
      batchSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
    },
    ({ steps, batchSize }) =>
      Effect.gen(function* () {
        const kernel = yield* makeProjectionKernel(makeWikiKernelConfig())
        const sql = yield* SqlClient.SqlClient
        const people = [person("p0"), person("p1"), person("p2")]
        const articles = [article("a0"), article("a1"), article("a2")]

        for (let i = 0; i < people.length; i++) {
          yield* kernel.append(
            PersonSignedUpDepot,
            { personId: people[i]!, signedUpAt: utc(100 + i), bootstrapVouched: i === 0 },
            { commandId: `init-${i}`, ack: "append" },
          )
        }

        let seq = 0
        for (const step of steps) {
          seq += 1
          const ts = utc(1_000 + seq * 10)
          if (step._tag === "HeightClaim") {
            yield* kernel.append(
              HeightClaimDepot,
              {
                claimId: claim(`c-${seq}`),
                articleId: articles[step.articleIdx]!,
                authorId: people[step.authorIdx]!,
                minCm: step.minCm,
                maxCm: step.minCm + step.deltaCm,
                confidence: "OBSERVED",
                claimedAt: ts,
              },
              { commandId: `step-${seq}`, ack: "append" },
            )
          } else if (step._tag === "Vouch") {
            yield* kernel.append(
              PersonVouchedDepot,
              { voucherId: people[0]!, vouchedPersonId: people[step.targetIdx]!, reason: "ok", vouchedAt: ts },
              { commandId: `step-${seq}`, ack: "append" },
            )
          } else if (step._tag === "WithdrawVouch") {
            yield* kernel.append(
              VouchWithdrawnDepot,
              { voucherId: people[0]!, vouchedPersonId: people[step.targetIdx]!, reason: null, withdrawnAt: ts },
              { commandId: `step-${seq}`, ack: "append" },
            )
          } else {
            yield* kernel.append(
              PersonStandingDecidedDepot,
              { personId: people[step.targetIdx]!, decision: step.decision, reason: "mod", decidedAt: ts },
              { commandId: `step-${seq}`, ack: "append" },
            )
          }
          // Process incrementally with the arbitrary batch size.
          if (seq % batchSize === 0) yield* kernel.processBatch(batchSize)
        }
        yield* kernel.catchUp(batchSize)

        const snapshotTables = () =>
          Effect.all({
            standing: sql`SELECT person_id, standing, active_vouch_count, vouches_revoked FROM wiki_person_standing ORDER BY person_id`,
            heights: sql`SELECT article_id, min_cm, max_cm, total_claim_count, visible_claim_count FROM wiki_height_summaries ORDER BY article_id`,
            queue: sql`SELECT item_id, item_kind, priority, status FROM wiki_moderation_queue ORDER BY item_id`,
          })

        const beforeRebuild = yield* snapshotTables()
        yield* kernel.rebuild({ batchSize: 100 })
        const afterRebuild = yield* snapshotTables()

        expect(afterRebuild).toEqual(beforeRebuild)
      }).pipe(Effect.provide(makeWikiTursoLayer(":memory:"))),
    { arbitrary: { runs: 15 } },
  )
})
