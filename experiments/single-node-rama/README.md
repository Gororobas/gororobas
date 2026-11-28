# Single-Node Rama on Effect & Turso

A formally verified, single-node adaptation of **Red Planet Labs Rama** built on **Effect v4** and **Turso/SQLite**, implementing the event-sourced DAG architecture from `apps/wiki-explorations/canvases/article-projections.json`.

## Why Single-Node Rama?

Distributed Rama collapses queues, stream processors, caches, and databases into four composable concepts:

| Rama Primitive | Distributed Rama | Single-Node Rama (`src/rama/`) |
| --- | --- | --- |
| **Depots** | Partitioned, replicated append-only logs | Typed Effect Schema append-only log (`rama_depot_records`) with global causal `offset`, `commandId` idempotency, conflict rejection, and Rama ack levels (`none`, `appendAck`, `ack`) |
| **ETL Topologies** | Distributed stream & microbatch tasks | Validated DAG of typed `Transformation` stages running bounded microbatches with dirty-key propagation and single-transaction ACID commits |
| **PStates** | Partitioned, subindexed nested stores | Single-writer owned typed key-value stores (`rama_pstate_entries`) with composable Specter-style `Path` navigators, internal reverse indexes for $O(\text{affected})$ retraction, generation-based atomic rebuilds, and reactive `Proxy` subscriptions |
| **Query Topologies** | Distributed scatter-gather reads | Read-only Effect compositions over committed PStates (e.g., `ArticleDocument`, read-time context affinity) with optional `minOffset` read-your-write barriers |
| **Triggers** | Foreign depot appends & workflows | **Reactive outbox triggers** (transactional outbox committed atomically with microbatches, suppressed during rebuilds) + **Serialized guarded commands** (catch-up to `depotHead` under a gate before checking derived state, eliminating TOCTOU races) |

Removing distributed partitioning, Raft replication, and cross-node routing cuts complexity by an order of magnitude while keeping Rama's exact-once microbatch guarantees, replay equivalence, reactive subscriptions, and zero-downtime versioned rebuilds.

## Mapping to `apps/wiki-explorations`

Every node kind in `apps/wiki-explorations/canvases/article-projections.json` maps 1-to-1:

- **Event** → `Depot` (`PersonSignedUp`, `PersonVouched`, `VouchWithdrawn`, `PersonReported`, `PersonStandingDecided`, `ClaimReported`, `ClaimReportSettled`, `ClaimEvaluated`, `ArticleNameClaim`, `HeightClaim`, `WikidataIdClaim`, `GbifTaxonIdClaim`, `ProfileContextRecorded`, `PlaceClimateProfileComputed`, `WikidataRecordReceived`, `GbifTaxonMetadataReceived`, `ExternalFetchFailed`)
- **Property** → `PState` (`StandingByPersonId`, `VouchesByVoucherId`, `OpenPersonReportsByPersonId`, `ClaimVisibilityById`, `ReportOutcomesByPersonId`, `VoucherRecordsByPersonId`, `ProfileContextsById`, `ClimateProfilesByPlaceId`, `ContextDimensionsById`, `ArticlesByWikidataId`, `WikidataIdConflicts`, `ArticlesByGbifTaxonId`, `GbifTaxonIdConflicts`, `GbifObservationsById`, `GbifTaxonomyByArticleId`, `NamesByArticleId`, `HeightSummariesByArticleId`, `ModerationQueue`, `ArticleDocument`)
- **Transformation** → `Transformation` (14 stages validated as a strict DAG with single-writer PState ownership; private reverse indexes handle multi-article retraction when a contributor's vouch is withdrawn or a person is blocked)
- **Trigger** → `ReactiveTrigger` (`FetchWikidataEntity`, `FetchGbifTaxonData`) and `GuardedCommand` (`VouchForPerson`), deliberately excluded from dataflow cycle detection

## Verification Triad

### 1. Formal Verification (TLA+ / TLC)

Exhaustively model-checked **before implementation** using TLC (`formal/SingleNodeRama.tla`, `formal/WikiDomain.tla`), plus automated negative ("able-to-fail") mutation proofs following the imported `pstack` formal verification workflow:

- **`SingleNodeRama.tla`**: 6,064,837 states generated (802,399 distinct states) — proves exact-once replay equivalence, atomic microbatch commits, `commandId` uniqueness, `ack` linearizability, no phantom triggers on pre-commit crash, rebuild equivalence, and guarded command TOCTOU safety.
- **`WikiDomain.tla`**: 40,763 states generated (21,204 distinct states) — proves standing gating, immediate conduct hiding, quality-report visibility, lossless evidence retention, blocked reporter invalidation, and exclusive Wikidata/GBIF ID ownership + conflict handover.
- **6 Negative Mutation Checks**: Deliberately break TOCTOU catch-up, outbox atomicity, commit atomicity, ack barrier, blocked reporter filtering, and standing gating; TLC catches every break with the expected invariant violation.

### 2. Property-Based Testing (`fast-check`)

- **Path Navigator Laws**: identity, put-get, put-put, and composition laws.
- **Replay Equivalence & Crash/Batch-Size Invariance**: arbitrary generated Wiki event sequences processed with random batch sizes and injected pre-commit crashes always match single-pass replay from offset 0 (caught a real batch-size bug in `AssembleArticleDocument` during development where conflicted-only articles were omitted on single-pass!).
- **Turso/SQLite vs In-Memory Backend Equivalence**: arbitrary Wiki traces produce identical committed PState snapshots on both backends.
- **Lossless Standing Reversibility**: blocking and unblocking a contributor across arbitrary articles restores the exact prior height summaries.

### 3. Deterministic Simulation Testing (`src/simulation/simulator.ts`)

- Seeded Mulberry32 PRNG driving 20 independent seeds × 80 interleaved steps (1,600 simulation ticks) with 30% injected microbatch pre-commit crashes, 35% flaky external fetch failures, guarded `VouchForPerson` commands, conduct/quality reports, competing Wikidata/GBIF claims, and mid-flight rebuilds.
- Asserts all engine and domain invariants on every single tick, and proves 100% bit-for-bit trace determinism per seed.

## Commands

Run from the repository root:

```sh
# 1. Formal verification (TLC + negative mutation proofs)
node experiments/single-node-rama/scripts/verify-formal.mjs

# 2. Strict TypeScript type-check
pnpm exec tsc --noEmit -p experiments/single-node-rama/tsconfig.json

# 3. Unit, Wiki workflow, Property-Based, and Deterministic Simulation tests
pnpm exec vitest --run --config experiments/single-node-rama/vitest.config.ts

# 4. Disk-backed Turso/SQLite throughput & latency benchmark
pnpm exec tsx experiments/single-node-rama/scripts/benchmark.ts
```

## Benchmark (Disk-Backed Turso/SQLite)

Measured with `scripts/benchmark.ts` on macOS (local SQLite/Turso file):

- **Synchronous `ack` writes (1 event/tx + full 14-stage DAG commit):** ~194 tx/sec (~5.2 ms/tx)
- **Microbatched writes (`batch=32`):** ~367 tx/sec (~2.7 ms/tx)
- **`ArticleDocument` PState reads:** ~9,605 reads/sec (~0.10 ms/read)
