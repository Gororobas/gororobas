import { Effect } from "effect"

import type { CommandIdConflictError, OffsetOutOfRangeError, StorageFaultError } from "./errors.js"

export interface RawDepotRecord {
  readonly offset: number
  readonly depot: string
  readonly commandId: string
  readonly payloadJson: string
  readonly appendedAtMs: number
}

export interface AppendResult {
  readonly offset: number
  readonly deduplicated: boolean
}

export type PStateMutation =
  | {
      readonly kind: "put"
      readonly pstateName: string
      readonly key: string
      readonly valueJson: string
    }
  | {
      readonly kind: "delete"
      readonly pstateName: string
      readonly key: string
    }

export interface OutboxIntentInput {
  readonly idempotencyKey: string
  readonly triggerName: string
  readonly sourceOffset: number
  readonly payloadJson: string
}

export interface OutboxIntentRecord extends OutboxIntentInput {
  readonly status: "PENDING" | "COMPLETED" | "FAILED"
  readonly attempts: number
  readonly lastError: string | null
}

export interface CommittedSnapshot {
  readonly committedOffset: number
  readonly generation: number
  readonly pstates: ReadonlyMap<string, ReadonlyMap<string, string>>
}

/**
 * Storage contract matching SingleNodeRama.tla's atomic primitives:
 * - appendDepotRecord: durable append with CommandId idempotency & conflict detection
 * - commitMicrobatch: SINGLE atomic transaction writing PStates + checkpoint offset + trigger outbox
 * - commitRebuild: writes a complete replayed generation and swaps active generation atomically
 */
export interface RamaStorage {
  readonly initialize: () => Effect.Effect<void, StorageFaultError>

  readonly appendDepotRecord: (input: {
    readonly depot: string
    readonly commandId: string
    readonly payloadJson: string
    readonly appendedAtMs: number
  }) => Effect.Effect<AppendResult, CommandIdConflictError | StorageFaultError>

  readonly getLatestDepotOffset: () => Effect.Effect<number, StorageFaultError>

  readonly readDepotRange: (
    afterOffset: number,
    limit: number,
  ) => Effect.Effect<readonly RawDepotRecord[], StorageFaultError>

  readonly getCommittedOffset: () => Effect.Effect<number, StorageFaultError>

  readonly readPStateEntry: (
    pstateName: string,
    key: string,
  ) => Effect.Effect<string | undefined, StorageFaultError>

  readonly readPStateEntries: (
    pstateName: string,
  ) => Effect.Effect<ReadonlyMap<string, string>, StorageFaultError>

  readonly readCommittedSnapshot: () => Effect.Effect<CommittedSnapshot, StorageFaultError>

  /**
   * Atomically commits all PState mutations, advances committedOffset from expectedOffset
   * to nextOffset, and inserts new transactional outbox intents.
   * Any failure rolls back every mutation completely (exact-once invariant).
   */
  readonly commitMicrobatch: (input: {
    readonly expectedOffset: number
    readonly nextOffset: number
    readonly mutations: readonly PStateMutation[]
    readonly outboxIntents: readonly OutboxIntentInput[]
  }) => Effect.Effect<void, StorageFaultError | OffsetOutOfRangeError>

  /**
   * Atomically swaps active PState storage to a rebuilt generation at targetOffset
   * without touching the trigger outbox.
   */
  readonly commitRebuild: (input: {
    readonly targetOffset: number
    readonly pstates: ReadonlyMap<string, ReadonlyMap<string, string>>
  }) => Effect.Effect<number, StorageFaultError | OffsetOutOfRangeError>

  readonly listPendingOutboxIntents: () => Effect.Effect<
    readonly OutboxIntentRecord[],
    StorageFaultError
  >

  readonly listAllOutboxIntents: () => Effect.Effect<
    readonly OutboxIntentRecord[],
    StorageFaultError
  >

  readonly markOutboxCompleted: (idempotencyKey: string) => Effect.Effect<void, StorageFaultError>

  readonly markOutboxFailed: (
    idempotencyKey: string,
    errorMessage: string,
    permanent: boolean,
  ) => Effect.Effect<void, StorageFaultError>
}
