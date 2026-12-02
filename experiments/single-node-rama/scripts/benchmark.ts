import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { makeRamaRuntime, makeTursoSqlLayer, makeTursoStorage } from "../src/rama/index.js"
import {
  type ArticleId,
  type ClaimId,
  type PersonId,
  type ReportId,
  WikiDepots,
  WikiModuleEffect,
  type WikidataId,
  makeWikiQueries,
  utcMs,
} from "../src/wiki/index.js"

const dir = mkdtempSync(join(tmpdir(), "rama-bench-"))
const dbFile = join(dir, "bench.db")

const program = Effect.scoped(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const storage = makeTursoStorage(sql, "wiki-bench")
    const mod = yield* WikiModuleEffect
    const runtime = yield* makeRamaRuntime(mod, storage, { defaultBatchSize: 64 })
    const queries = makeWikiQueries(runtime)

    // Realistic seed: 50 users, 500 articles with height + Wikidata claims
    for (let u = 0; u < 50; u++) {
      yield* runtime.append(
        WikiDepots.PersonSignedUp,
        { personId: `user-${u}` as PersonId, signedUpAt: utcMs(1_000 + u), bootstrapVouched: true },
        { commandId: `boot-u-${u}`, ackLevel: "appendAck" },
      )
    }
    for (let a = 0; a < 500; a++) {
      const personId = `user-${a % 50}` as PersonId
      const articleId = `plant-${a}` as ArticleId
      yield* runtime.append(
        WikiDepots.HeightClaim,
        {
          claimId: `seed-hc-${a}` as ClaimId,
          articleId,
          minimumCm: 20 + (a % 30),
          maximumCm: 100 + (a % 50),
          provenance: { _tag: "CONTRIBUTOR", personId },
          context: null,
        },
        { commandId: `seed-hc-${a}`, ackLevel: "appendAck" },
      )
      yield* runtime.append(
        WikiDepots.WikidataIdClaim,
        {
          claimId: `seed-wd-${a}` as ClaimId,
          articleId,
          wikidataId: `Q${10000 + a}` as WikidataId,
          provenance: { _tag: "CONTRIBUTOR", personId },
          claimedAt: utcMs(2_000 + a),
        },
        { commandId: `seed-wd-${a}`, ackLevel: "appendAck" },
      )
    }
    yield* runtime.drain(128)

    // 1. Synchronous ack ClaimReported latency at N=500 articles (previously triggered full-DB cascade!)
    const reportCount = 50
    const tReport = performance.now()
    for (let i = 0; i < reportCount; i++) {
      yield* runtime.append(
        WikiDepots.ClaimReported,
        {
          reportId: `bench-rep-${i}` as ReportId,
          articleId: `plant-${i}` as ArticleId,
          target: { _tag: "CLAIM", claimId: `seed-hc-${i}` as ClaimId },
          reason: "SPAM",
          note: null,
          reporterId: "user-0" as PersonId,
          reportedAt: utcMs(50_000 + i),
        },
        { commandId: `bench-rep-${i}`, ackLevel: "ack" },
      )
    }
    const reportElapsedMs = performance.now() - tReport
    const reportTps = (reportCount / reportElapsedMs) * 1000

    // 2. Microbatched HeightClaim ingestion (batch=64) at N=500 articles
    const batchCount = 400
    const tBatch = performance.now()
    for (let i = 0; i < batchCount; i++) {
      yield* runtime.append(
        WikiDepots.HeightClaim,
        {
          claimId: `batch-hc-${i}` as ClaimId,
          articleId: `plant-${i % 500}` as ArticleId,
          minimumCm: 15 + (i % 25),
          maximumCm: 90 + (i % 60),
          provenance: { _tag: "CONTRIBUTOR", personId: `user-${i % 50}` as PersonId },
          context: null,
        },
        { commandId: `batch-cmd-${i}`, ackLevel: "appendAck" },
      )
    }
    yield* runtime.drain(64)
    const batchElapsedMs = performance.now() - tBatch
    const batchTps = (batchCount / batchElapsedMs) * 1000

    // 3. Point ArticleDocument & Paginated SQL ModerationQueue reads
    const readCount = 200
    const tRead = performance.now()
    for (let i = 0; i < readCount; i++) {
      yield* queries.getArticleDocument(`plant-${i % 500}` as ArticleId)
    }
    const readElapsedMs = performance.now() - tRead
    const readsPerSec = (readCount / readElapsedMs) * 1000

    const tMod = performance.now()
    for (let i = 0; i < 100; i++) {
      yield* queries.getModerationQueue({ category: "CLAIM_REPORTS", limit: 20, offset: 0 })
    }
    const modElapsedMs = performance.now() - tMod

    console.log("=== Refactored Single-Node Rama on Disk-Backed Turso/SQLite (500 articles, 50 users) ===")
    console.log(
      `Sync ack ClaimReported (O(affected)): ${reportCount} tx in ${reportElapsedMs.toFixed(1)} ms (${reportTps.toFixed(1)} tx/sec, ${(reportElapsedMs / reportCount).toFixed(2)} ms/tx)`,
    )
    console.log(
      `Microbatched HeightClaim (batch=64):  ${batchCount} tx in ${batchElapsedMs.toFixed(1)} ms (${batchTps.toFixed(1)} tx/sec, ${(batchElapsedMs / batchCount).toFixed(2)} ms/tx)`,
    )
    console.log(
      `ArticleDocument PState reads:         ${readCount} reads in ${readElapsedMs.toFixed(1)} ms (${readsPerSec.toFixed(1)} reads/sec, ${(readElapsedMs / readCount).toFixed(2)} ms/read)`,
    )
    console.log(
      `Paginated SQL ModerationQueue reads:  100 queries in ${modElapsedMs.toFixed(1)} ms (${(100 / modElapsedMs * 1000).toFixed(1)} qps, ${(modElapsedMs / 100).toFixed(2)} ms/query)`,
    )
  }),
).pipe(Effect.provide(makeTursoSqlLayer(dbFile)))

try {
  await Effect.runPromise(program)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
