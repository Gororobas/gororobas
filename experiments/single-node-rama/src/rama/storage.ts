import { Context, type Effect } from "effect"

import type {
  CommandIdConflictError,
  DepotOffset,
  Generation,
  OffsetOutOfRangeError,
  StorageFaultError,
} from "./errors.js"

// ─── Storage Record Shapes ────────────────────────────────────────────────────

export interface RawDepotRecord {
  readonly offset: DepotOffset
  readonly depot: string
  readonly schemaVersion: number
  readonly commandId: string
  readonly payloadJson: string
  readonly appendedAtMs: number
  readonly traceParent: string | null
}

export interface AppendResult {
  readonly offset: DepotOffset
  readonly deduplicated: boolean
}

export interface TableRowColumns {
  readonly category?: string | null
  readonly priority?: number | null
  readonly sortKey?: number | null
  readonly searchText?: string | null
}

export type PStateMutation =
  | {
      readonly kind: "put"
      readonly pstateName: string
      readonly partitionKey: string
      readonly subKey: string
      readonly valueJson: string
    }
  | {
      readonly kind: "delete"
      readonly pstateName: string
      readonly partitionKey: string
      readonly subKey: string
    }
  | {
      readonly kind: "upsertTableRow"
      readonly pstateName: string
      readonly rowKey: string
      readonly valueJson: string
      readonly columns: TableRowColumns
    }
  | {
      readonly kind: "deleteTableRow"
      readonly pstateName: string
      readonly rowKey: string
    }

export interface TableQueryOptions {
  readonly category?: string
  readonly searchContains?: string
  readonly limit?: number
  readonly offset?: number
}

export interface RawTableRow {
  readonly rowKey: string
  readonly valueJson: string
  readonly category: string | null
  readonly priority: number
  readonly sortKey: number
  readonly searchText: string | null
}

export interface OutboxWorkflowInput {
  readonly idempotencyKey: string
  readonly workflowName: string
  readonly sourceOffset: DepotOffset
  readonly payloadJson: string
  readonly traceParent: string | null
}

export interface OutboxWorkflowRecord extends OutboxWorkflowInput {
  readonly status: "PENDING" | "COMPLETED" | "FAILED"
  readonly attempts: number
  readonly lastError: string | null
}

export interface PoisonRecord {
  readonly offset: DepotOffset
  readonly depot: string
  readonly commandId: string
  readonly errorMessage: string
  readonly quarantinedAtMs: number
}

/**
 * Snapshot of all committed PStates at a point in time.
 * For KV PStates, inner keys are `partitionKey` (with `subKey = ""`).
 * For Subindexed PStates, inner keys are `${partitionKey}\u0000${subKey}`.
 * For Table PStates, inner keys are `rowKey`.
 */
export interface CommittedSnapshot {
  readonly committedOffset: DepotOffset
  readonly generation: Generation
  readonly previousGeneration: Generation | null
  readonly pstates: ReadonlyMap<string, ReadonlyMap<string, string>>
  readonly tables: ReadonlyMap<string, ReadonlyMap<string, RawTableRow>>
}

export interface StorageMeta {
  readonly committedOffset: DepotOffset
  readonly activeGeneration: Generation
  readonly previousGeneration: Generation | null
}

export const SUBKEY_SEPARATOR = "\u0000"

/**
 * Hybrid Single-Node Rama storage contract (KV + Subindexed B-Tree + Structured SQL Table):
 * - Scoped strictly by `topologyName` across EVERY table.
 * - Gap-safe `readDepotRange` with explicit `maxOffset` upper bound.
 * - Single-statement atomic `active_generation` reads (zero read/rebuild race).
 * - Non-blocking chunked disk-backed shadow generation backfill + retained `oldGen` rollback.
 * - Poison dead-letter quarantine so a corrupt record never stalls unrelated projections.
 */
export interface RamaStorageService {
  readonly topologyName: string

  readonly initialize: () => Effect.Effect<void, StorageFaultError>

  readonly getMeta: () => Effect.Effect<StorageMeta, StorageFaultError>

  readonly appendDepotRecord: (input: {
    readonly depot: string
    readonly schemaVersion: number
    readonly commandId: string
    readonly payloadJson: string
    readonly appendedAtMs: number
    readonly traceParent: string | null
  }) => Effect.Effect<AppendResult, CommandIdConflictError | StorageFaultError>

  readonly getLatestDepotOffset: () => Effect.Effect<DepotOffset, StorageFaultError>

  readonly readDepotRange: (options: {
    readonly afterOffset: DepotOffset
    readonly limit: number
    /** Hard upper bound (inclusive) preventing SQLite AUTOINCREMENT gaps from over-replaying. */
    readonly maxOffset?: DepotOffset
    /** Optional depot filter backed by `(topology_name, depot_name, offset)` index. */
    readonly depotNames?: readonly string[]
  }) => Effect.Effect<readonly RawDepotRecord[], StorageFaultError>

  readonly getCommittedOffset: () => Effect.Effect<DepotOffset, StorageFaultError>

  // ── KV & Subindexed PState Reads ──

  readonly readEntry: (
    pstateName: string,
    partitionKey: string,
    subKey: string,
    generation?: Generation,
  ) => Effect.Effect<string | undefined, StorageFaultError>

  /** O(partition_size) prefix range scan over `(pstate_name, partition_key, *)`, sorted by sub_key. */
  readonly readPartition: (
    pstateName: string,
    partitionKey: string,
    generation?: Generation,
  ) => Effect.Effect<ReadonlyMap<string, string>, StorageFaultError>

  /** Full scan of a PState, returned in deterministic `(partitionKey, subKey)` order. */
  readonly readAllEntries: (
    pstateName: string,
    generation?: Generation,
  ) => Effect.Effect<ReadonlyMap<string, string>, StorageFaultError>

  // ── Structured SQL Table PState Reads ──

  readonly readTableRow: (
    pstateName: string,
    rowKey: string,
    generation?: Generation,
  ) => Effect.Effect<RawTableRow | undefined, StorageFaultError>

  readonly queryTableRows: (
    pstateName: string,
    options?: TableQueryOptions,
    generation?: Generation,
  ) => Effect.Effect<readonly RawTableRow[], StorageFaultError>

  readonly readCommittedSnapshot: () => Effect.Effect<CommittedSnapshot, StorageFaultError>

  // ── Atomic Microbatch Commit & Poison Quarantine ──

  readonly commitMicrobatch: (input: {
    readonly expectedOffset: DepotOffset
    readonly nextOffset: DepotOffset
    readonly mutations: readonly PStateMutation[]
    readonly outboxWorkflows: readonly OutboxWorkflowInput[]
    readonly poisonRecords?: readonly PoisonRecord[]
  }) => Effect.Effect<void, StorageFaultError | OffsetOutOfRangeError>

  readonly listPoisonRecords: () => Effect.Effect<readonly PoisonRecord[], StorageFaultError>

  // ── Non-Blocking Disk-Backed Shadow Generation Backfill & Rollback ──

  /** Allocates a fresh shadow generation number (`> activeGeneration`), cloning untouched PStates if selective. */
  readonly beginShadowGeneration: (options?: {
    /** PStates NOT in this set are copied directly from `activeGeneration` into the shadow generation. */
    readonly rebuildPStateNames?: ReadonlySet<string>
  }) => Effect.Effect<Generation, StorageFaultError>

  /** Writes a bounded chunk of mutations into a shadow generation (never blocks live reads/writes). */
  readonly writeShadowChunk: (input: {
    readonly generation: Generation
    readonly mutations: readonly PStateMutation[]
  }) => Effect.Effect<void, StorageFaultError>

  /** Atomically swaps `active_generation = shadowGeneration` (verifying `committedOffset === targetOffset`). */
  readonly swapActiveGeneration: (input: {
    readonly shadowGeneration: Generation
    readonly targetOffset: DepotOffset
    readonly keepPreviousGeneration: boolean
  }) => Effect.Effect<Generation, StorageFaultError | OffsetOutOfRangeError>

  /** Instant rollback to retained `previous_generation` if present. */
  readonly rollbackGeneration: () => Effect.Effect<Generation, StorageFaultError>

  /** Deletes all rows for a retired generation (scoped strictly to `topologyName`). */
  readonly purgeGeneration: (generation: Generation) => Effect.Effect<void, StorageFaultError>

  // ── Transactional Workflow Outbox ──

  readonly listPendingOutboxWorkflows: () => Effect.Effect<
    readonly OutboxWorkflowRecord[],
    StorageFaultError
  >

  readonly listAllOutboxWorkflows: () => Effect.Effect<
    readonly OutboxWorkflowRecord[],
    StorageFaultError
  >

  readonly markOutboxCompleted: (idempotencyKey: string) => Effect.Effect<void, StorageFaultError>

  readonly markOutboxFailed: (
    idempotencyKey: string,
    errorMessage: string,
    permanent: boolean,
  ) => Effect.Effect<void, StorageFaultError>
}

export class RamaStorage extends Context.Service<RamaStorage, RamaStorageService>()(
  "@gororobas/single-node-rama/RamaStorage",
) {}
