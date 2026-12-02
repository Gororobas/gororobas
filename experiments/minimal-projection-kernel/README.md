# Minimal Projection Kernel (Effect v4 + Native Turso SQLite + `effect/workflow`)

A minimal, self-contained alternative to `experiments/single-node-rama/`: instead of emulating a key-value PState store with Specter navigators inside SQLite, this experiment builds a **minimal Effect v4 Projection Kernel (~490 non-empty LOC / 529 total LOC) directly over native indexed Turso/SQLite tables** (`@gororobas/effect-sql-turso`, `effect/sql`, `effect/workflow`).

## Core Primitives (`src/kernel.ts`)

1. **Typed, Versioned Event Depot (`defineDepot`)**:
   - Effect Schema codecs with `version` + sequential `upcasters` chain (`v1 -> v2 -> ...`) applied transparently on replay.
   - Canonical sorted-key JSON serialization (`Schema.fromJsonString`, zero sync throws) enforcing `command_id` idempotency and rejecting mismatched payloads (`CommandIdConflictError`).
   - Automatic W3C `traceparent` capture into `kernel_events.trace_context` via `Effect.currentSpan`.
2. **Declarative Stage DAG (`defineStage` + `validateStageDag`)**:
   - Two explicit stage kinds: **`fold`** (reads event depots, writes lossless evidence/state tables) and **`view`** (pure derived SQL tables with `inputDepots: []`).
   - Validated at startup with Kahn's topological sort: rejects cycles, unknown upstream stages, duplicate IDs, impure view stages, and multi-writer table ownership.
3. **Native Indexed Turso/SQLite Projection Tables (`defineSqlProjection`)**:
   - Real SQLite DDL, secondary B-tree indexes, and native **Turso FTS indexes (`CREATE INDEX ... USING fts`)**.
   - Each generation lives in physical table `<table>__g<N>` behind an atomically swapped `VIEW <table>` (plus `kernel.activeTable(proj)` for physical-table FTS queries).
   - **Disk-backed `rebuild()`**: materializes `g(N+1)` on disk, replays bounded ranges (`WHERE offset > cursor AND offset <= targetOffset`) with outbox triggers suppressed, flips all `VIEW`s in one transaction, and **retains `oldGen`** for instant zero-replay `rollback()` and explicit `gcOldGenerations()`.
   - **Zero-replay `rebuildViews()`**: recomputes `view` stages directly from current active fold SQL tables (`depotRecordsRead: 0`) into new generations with atomic view swaps.
4. **Unified Write Serialization & TOCTOU-Safe Guarded Commands**:
   - A single `Semaphore(1)` write gate serializes `append`, `processBatch`/`catchUp`, `runGuardedCommand`, and generation flips on top of Turso's `BEGIN IMMEDIATE` transactions.
   - `runGuardedCommand` catches up to depot head, checks fresh SQL projections, and appends the resulting event under the same permit — eliminating the `BLOCK` vs `VouchForPerson` TOCTOU window.
5. **Transactional Outbox → `effect/workflow`**:
   - Stages call `ctx.enqueueWorkflow(workflow, payload, sourceOffset)` which writes to `kernel_outbox` atomically inside the microbatch transaction (and is suppressed when `ctx.isRebuild === true`).
   - `drainOutbox()` dispatches pending rows through `WorkflowEngine` (`Workflow.make` + `Activity.make`).
6. **Idiomatic Effect v4**:
   - `Context.Service`, `Layer.effect` (scoped), `SubscriptionRef` for `committedOffset` (no manual `Deferred` set), `Schema.TaggedError`, `SqlSchema`, `Effect.fn` spans, and `@effect/vitest` (`it.effect` + `it.effect.prop`).

## Gororobas Vertical Domain Slice (`src/wiki-slice.ts`)

Proves the kernel end-to-end on Gororobas' gnarliest projection requirements:

- **11 Depots**: `PersonSignedUp`, `PersonVouched`, `VouchWithdrawn`, `PersonStandingDecided`, `HeightClaim` (V2 with V1→V2 upcaster), `ArticleNameClaim`, `ClaimReported`, `ClaimReportSettled`, `WikidataIdClaim`, `WikidataRecordReceived` (emitted by `FetchWikidataWorkflow`), and `LoroDocSnapshotRecorded` (real `loro-crdt` snapshots flowing through the same kernel).
- **Indexed SQL Projections**:
  - `wiki_person_standing` & `wiki_person_vouches`
  - `wiki_claim_reports` & `wiki_claim_visibility` (immediate conduct hiding, quality stays visible, blocked-reporter invalidation)
  - `wiki_height_evidence` & `wiki_height_summaries` ($O(\text{affected})$ recomputation via indexed `author_id`, lossless evidence retained so vouch withdrawal/blocking is 100% reversible)
  - `wiki_article_names`, `wiki_wikidata_claims`, `wiki_wikidata_state`, `wiki_loro_snapshots`
  - `wiki_moderation_queue` *(pure view)*: real SQL `ORDER BY priority DESC, created_at_ms ASC LIMIT ... OFFSET ...` with filtering (not a single `"global"` JSON blob!)
  - `wiki_article_search` *(pure view)*: real Turso trigram/BM25 FTS (`fts_match` / `fts_score`) across accent-folded article names, Wikidata scientific names, and Loro CRDT plain-text extracts.

## Side-by-Side Comparison vs `experiments/single-node-rama/`

| Dimension | `experiments/single-node-rama/` | `experiments/minimal-projection-kernel/` |
| --- | --- | --- |
| **Core engine LOC** | 3,062 LOC (`src/rama/*.ts`) | **529 LOC** (`src/kernel.ts` + `src/index.ts`, ~490 non-empty) |
| **Wiki domain LOC** | 3,505 LOC (`src/wiki/*.ts`, 17 depots, 19 PStates) | 1,253 LOC (`src/wiki-slice.ts`, 11 depots, 12 SQL tables, workflow & FTS queries) |
| **Storage model** | 4-table KV JSON emulation (`rama_pstate_entries`) | Native typed SQLite/Turso tables, B-tree indexes, & Turso FTS indexes |
| **Query ergonomics** | Specter-style `PathNavigator`s + in-memory JS filtering/sorting | Standard SQL & `SqlSchema` (`JOIN`, `GROUP BY`, `LIMIT/OFFSET`, `fts_match`) |
| **Pagination & FTS** | Single `"global"` JSON blob for `ModerationQueue`; no native FTS | Native SQL indexed pagination (`wiki_moderation_queue`) & Turso FTS (`wiki_article_search`) |
| **Selective view rebuild** | Full PState rebuild from offset 0 (in-memory staging) | Disk-backed generation tables + **zero-replay pure-view rebuilds** (`depotRecordsRead: 0`) |
| **Rollback safety** | Old generation deleted inside rebuild commit tx | Old generation physical tables retained on disk for instant atomic `rollback()` + explicit GC |
| **Write concurrency** | Separate append vs guarded lock paths (needed audit fix) | Single unified `Semaphore(1)` write gate + `BEGIN IMMEDIATE` |
| **Schema evolution** | Raw JSON payloads without version column | `schema_version` column + sequential `upcasters` chain |
| **External side effects** | Custom `ReactiveTrigger` + optional `WorkflowTask` wrapper | First-class `effect/workflow` (`Workflow.make` + `WorkflowEngine`) via transactional outbox |
| **Formal verification** | TLA+/TLC specs + negative mutation proofs + 20-seed DST | `@effect/vitest` unit/integration tests + `it.effect.prop` replay-equivalence PBT |

## When to Choose Which

- **Choose `minimal-projection-kernel` (recommended default for Gororobas)** when you are running on a single-node Turso/SQLite database and need real relational queries, SQL pagination, secondary indexes, Turso FTS / vector search, fast zero-replay view iteration, and minimal operational surface area (~500 LOC you can hold in your head).
- **Choose `single-node-rama` patterns** if you specifically want an in-memory storage adapter for pure-browser sandboxes (`makeMemoryStorage`), deeply nested document path-patching with reactive per-key `Proxy` diffs, or a closer stepping stone to a future multi-partition distributed Rama-like topology.

## Commands

Run from the repository root:

```sh
# Type-check (zero errors, zero `as any` / `@ts-ignore` / `@ts-expect-error`)
pnpm exec tsc --noEmit -p experiments/minimal-projection-kernel/tsconfig.json

# Run full test suite (DAG validation, idempotency, V1->V2 upcasting, TOCTOU, effect/workflow, disk rebuild/rollback/GC, zero-replay view rebuild, Turso FTS, Loro CRDT, it.effect.prop PBT)
pnpm exec vitest --run --config experiments/minimal-projection-kernel/vitest.config.ts
```
