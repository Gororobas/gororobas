# Single-Node Rama on Effect v4 & Turso

A formally specified, single-node adaptation of **Red Planet Labs Rama** built on **Effect v4** (`effect`, `effect/sql`, `effect/workflow`) and **Turso/SQLite**, implementing the event-sourced DAG architecture from `apps/wiki-explorations/canvases/article-projections.json`.

> **Companion Minimal Experiment:** See [`experiments/minimal-projection-kernel/`](../minimal-projection-kernel/README.md) for a ~400 LOC minimal alternative exploring whether Gororobas can get 90% of the benefit directly on native indexed Turso SQL tables + `effect/workflow` without custom KV PStates or Path navigators.

## Why Single-Node Rama?

Distributed Rama collapses queues, stream processors, caches, and databases into four composable concepts:

| Rama Primitive | Distributed Rama | Single-Node Rama (`src/rama/`) |
| --- | --- | --- |
| **Depots** | Partitioned, replicated append-only logs | Versioned Effect Schema append-only logs (`defineDepot` / `defineVersionedDepot`) in `rama_depot_records` with `schema_version` upcaster chains, global causal `offset`, `commandId` idempotency, conflict rejection, W3C `traceparent` capture, poison-record quarantine, and Rama ack levels (`none`, `appendAck`, `ack`) |
| **Microbatch Topologies** | Distributed ETL stream & microbatch tasks | Validated DAG (`defineMicrobatchTopology` + `defineStage`) split into `kind: "fold"` (depot → evidence) and `kind: "view"` (evidence → read model) stages, with runtime-enforced IO boundaries, dirty-key propagation, strict $O(\text{affected})$ incremental maintenance, and single-transaction ACID commits |
| **PStates** | Partitioned, subindexed nested stores | Hybrid storage with single-writer ownership: **Key-Value PStates** (`defineKeyValuePState`), **Subindexed PStates** (`defineSubindexedPState` with storage-pushed-down `SubindexPath` navigation + Specter-style `Path` combinators), and **Indexed SQL Table PStates** (`defineTablePState` with SQL filtering, priority sorting, and pagination). Supports generation-swapped chunked shadow rebuilds, retained `previousGeneration` instant rollback, and reactive `SubscriptionRef` / `Stream` proxies |
| **Query Topologies** | Distributed scatter-gather reads | Read-only Effect compositions (`defineQueryTopology`) over committed PStates & SQL tables (e.g., `ArticleDocument`, read-time context affinity, paginated `ModerationQueue`) with optional `minOffset` read-your-write barriers and single-statement `active_generation` reads |
| **Workflow Tasks & Guarded Commands** | Foreign depot appends & workflows | **`effect/workflow` transactional outbox (`defineWorkflowTask`)**: intents commit atomically with the microbatch, are suppressed during rebuilds, and dispatch idempotently to `WorkflowEngine`. **Serialized guarded commands (`defineGuardedCommand`)**: acquire the unified `writeGate` shared with plain `append()`, catch up to `depotHead`, validate derived state, and append atomically (TOCTOU-proof) |

Removing distributed partitioning, Raft replication, and cross-node routing cuts complexity by an order of magnitude while keeping Rama's exact-once microbatch guarantees, replay equivalence, reactive subscriptions, and zero-downtime versioned rebuilds.

## Code Layout

- **`src/rama/`** — Generic Single-Node Rama kernel:
  - `errors.ts` — Branded IDs (`DepotOffset`, `Generation`, `CommandId`) and `Schema.TaggedError` hierarchy
  - `depot.ts` — `defineDepot`, `defineVersionedDepot` (with `V1 -> V2 -> ...` upcasters), `decodeDepotRecord`
  - `pstate.ts` — `defineKeyValuePState`, `defineSubindexedPState`, `defineTablePState`, Specter-style `Path`, and pushed-down `SubindexPath`
  - `workflow-task.ts` — `defineWorkflowTask` bridging Rama's transactional outbox to `effect/workflow`
  - `graph.ts` — `defineStage`, `defineMicrobatchTopology`, `defineQueryTopology`, `defineGuardedCommand`, `defineSlice`, `composeModule`, DAG validation, and `describeTopology()` introspection
  - `storage.ts`, `storage-memory.ts`, `storage-turso.ts` — `RamaStorage` service + Memory & multi-topology Turso/SQLite hybrid backends
  - `engine.ts` — `RamaRuntime` Effect service (`Layer.scoped`), unified `writeGate`, microbatch loop, OTEL `Effect.fn` spans / `SpanLink`s / `Metric`s, chunked shadow rebuilds, rollback, and `effect/workflow` outbox bridge
- **`src/wiki/`** — Vertical-slice Wiki Projections module (decomposed from the original monolith):
  - `schemas.ts` (branded domain IDs + `Schema.DateTimeUtcFromMillis`), `depots.ts`, `pstates.ts`, `workflows.ts` (`FetchWikidataEntityWorkflow`, `FetchGbifTaxonWorkflow`)
  - `logic/standing.ts`, `logic/affinity.ts` (pure domain logic with `PRIVATE` context privacy & deterministic ID tie-breaking)
  - `slices/`: `standing`, `claim-visibility`, `voucher-records`, `contexts`, `external-ids`, `gbif-taxonomy`, `names`, `heights`, `moderation-queue`, `article-document`
  - `queries/wiki-queries.ts`, `module.ts` (`composeModule` + `WikiWorkflowsLive`)
- **`formal/`** — Executable Quint specifications (`single_node_rama.qnt`, `wiki_domain.qnt`, and `*_test.qnt`) + legacy TLA+ reference specs. See [`formal/README.md`](./formal/README.md).
- **`docs/`** — Production operations guide ([`docs/operations-guide.md`](./docs/operations-guide.md)) and runnable workbench + P2 roadmap ([`docs/p2-and-workbench-plan.md`](./docs/p2-and-workbench-plan.md)).

## Verification Triad

### 1. Formal Specifications (Quint + Legacy TLA+)

- **Quint specs** ([`formal/single_node_rama.qnt`](./formal/single_node_rama.qnt), [`formal/wiki_domain.qnt`](./formal/wiki_domain.qnt), and paired `*_test.qnt` suites) model unified write serialization, SQLite `AUTOINCREMENT` offset-gap-safe rebuilds, poison-record quarantine, `settledReasons` blocked-reporter safety, external name visibility, and `PRIVATE` context privacy. See [`formal/README.md`](./formal/README.md) for `quint typecheck`, `quint test`, and `quint run` commands.
- **Legacy TLA+ / TLC specs** (`SingleNodeRama.tla`, `WikiDomain.tla`) remain intact as historical references.

### 2. Property-Based Testing (`@effect/vitest` + Effect Schema Arbitraries)

Written with `@effect/vitest` (`it.effect`, `it.prop`, `it.effect.prop`) and Effect's built-in Schema Arbitraries (`test/properties.test.ts`):

- **Path Navigator Laws**: identity, put-get, put-put, and composition laws.
- **Replay Equivalence & Crash/Batch-Size Invariance**: arbitrary generated Wiki event sequences with random batch sizes and injected pre-commit crashes always match single-pass replay from offset 0.
- **Turso/SQLite vs In-Memory Backend Equivalence**: arbitrary Wiki traces produce identical committed KV PStates and SQL Table PStates on both backends.
- **Lossless Standing Reversibility**: blocking and unblocking a contributor across arbitrary articles restores the exact prior height summaries.

### 3. Deterministic Simulation Testing & Complexity Regression (`test/dst.test.ts`, `test/wiki-projections.test.ts`)

- Seeded Mulberry32 PRNG driving 20 independent seeds × 80 interleaved steps (1,600 simulation ticks) with 30% injected microbatch pre-commit crashes, 35% flaky `effect/workflow` external fetches, guarded `VouchForPerson` commands, conduct/quality reports, competing Wikidata/GBIF claims, and mid-flight generation rebuilds.
- Asserts all engine and domain invariants on every tick and proves bit-for-bit trace determinism per seed.
- Includes an explicit **$O(\text{affected})$ complexity regression test** verifying that reporting/hiding a claim on 1 article out of 250 touches $O(1)$ PState reads/writes rather than scanning all articles.

## Commands

Run from the repository root:

```sh
# 1. Strict TypeScript type-check
pnpm exec tsc --noEmit -p experiments/single-node-rama/tsconfig.json

# 2. Unit, Wiki workflow, Property-Based, and Deterministic Simulation tests
pnpm exec vitest run --config experiments/single-node-rama/vitest.config.ts

# 3. Disk-backed Turso/SQLite throughput & latency benchmark (500 articles, 50 users)
pnpm exec tsx experiments/single-node-rama/scripts/benchmark.ts

# 4. Quint formal checks (requires `quint` CLI installed locally)
quint test experiments/single-node-rama/formal/single_node_rama_test.qnt --main single_node_rama_test
quint test experiments/single-node-rama/formal/wiki_domain_test.qnt --main wiki_domain_test
```

## Benchmark (Disk-Backed Turso/SQLite, 500 Articles & 50 Users)

Measured with [`scripts/benchmark.ts`](./scripts/benchmark.ts) on macOS (local SQLite/Turso file):

- **Synchronous `ack` `ClaimReported` ($O(\text{affected})$ across 500 articles):** ~187 tx/sec (~5.35 ms/tx)
- **Microbatched `HeightClaim` (`batch=64`):** ~646 tx/sec (~1.55 ms/tx)
- **`ArticleDocument` PState reads:** ~6,076 reads/sec (~0.16 ms/read)
- **Paginated SQL `ModerationQueue` queries:** ~3,959 qps (~0.25 ms/query)
