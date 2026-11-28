import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createRamaRuntime, makeTursoSqlLayer, makeTursoStorage } from "../src/rama/index.js"
import { WikiDepots, createWikiModule, makeWikiQueries } from "../src/wiki/index.js"

const dir = mkdtempSync(join(tmpdir(), "rama-bench-"))
const dbFile = join(dir, "bench.db")

const program = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const storage = makeTursoStorage(sql, "wiki-bench")
  const wiki = createWikiModule()
  const mod = yield* wiki.moduleEffect
  const runtime = yield* createRamaRuntime(mod, storage, { defaultBatchSize: 32 })
  const queries = makeWikiQueries(runtime)

  yield* runtime.append(
    WikiDepots.PersonSignedUp,
    { personId: "founder", signedUpAtMs: 1_000, bootstrapVouched: true },
    { commandId: "boot-founder", ackLevel: "ack" },
  )

  // 1. Synchronous ack throughput (1 tx = durable append + full DAG microbatch commit)
  const syncCount = 200
  const t0 = performance.now()
  for (let i = 0; i < syncCount; i++) {
    const articleId = `plant-${i % 20}`
    yield* runtime.append(
      WikiDepots.HeightClaim,
      {
        claimId: `sync-hc-${i}`,
        articleId,
        minimumCm: 20 + (i % 30),
        maximumCm: 100 + (i % 50),
        provenance: { _tag: "CONTRIBUTOR", personId: "founder" },
        context: null,
      },
      { commandId: `sync-cmd-${i}`, ackLevel: "ack" },
    )
  }
  const syncElapsedMs = performance.now() - t0
  const syncTps = (syncCount / syncElapsedMs) * 1000

  // 2. Microbatched throughput (appendAck + microbatch drain)
  const batchCount = 400
  const t1 = performance.now()
  for (let i = 0; i < batchCount; i++) {
    const articleId = `plant-${i % 20}`
    yield* runtime.append(
      WikiDepots.HeightClaim,
      {
        claimId: `batch-hc-${i}`,
        articleId,
        minimumCm: 15 + (i % 25),
        maximumCm: 90 + (i % 60),
        provenance: { _tag: "CONTRIBUTOR", personId: "founder" },
        context: null,
      },
      { commandId: `batch-cmd-${i}`, ackLevel: "appendAck" },
    )
  }
  yield* runtime.drain(32)
  const batchElapsedMs = performance.now() - t1
  const batchTps = (batchCount / batchElapsedMs) * 1000

  // 3. Query latency
  const readCount = 200
  const t2 = performance.now()
  for (let i = 0; i < readCount; i++) {
    yield* queries.getArticleDocument(`plant-${i % 20}`)
  }
  const readElapsedMs = performance.now() - t2
  const readsPerSec = (readCount / readElapsedMs) * 1000

  console.log("=== Single-Node Rama on Disk-Backed Turso/SQLite Benchmark ===")
  console.log(
    `Sync ack-level writes (1 event/tx):   ${syncCount} tx in ${syncElapsedMs.toFixed(1)} ms (${syncTps.toFixed(1)} tx/sec, ${(syncElapsedMs / syncCount).toFixed(2)} ms/tx)`,
  )
  console.log(
    `Microbatched writes (batch=32):       ${batchCount} tx in ${batchElapsedMs.toFixed(1)} ms (${batchTps.toFixed(1)} tx/sec, ${(batchElapsedMs / batchCount).toFixed(2)} ms/tx)`,
  )
  console.log(
    `ArticleDocument PState reads:         ${readCount} reads in ${readElapsedMs.toFixed(1)} ms (${readsPerSec.toFixed(1)} reads/sec, ${(readElapsedMs / readCount).toFixed(2)} ms/read)`,
  )
}).pipe(Effect.provide(makeTursoSqlLayer(dbFile)))

try {
  await Effect.runPromise(program)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
