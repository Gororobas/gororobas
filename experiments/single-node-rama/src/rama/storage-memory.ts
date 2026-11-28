import { Effect } from "effect"

import { CommandIdConflictError, OffsetOutOfRangeError, StorageFaultError } from "./errors.js"
import type {
  AppendResult,
  CommittedSnapshot,
  OutboxIntentRecord,
  RamaStorage,
  RawDepotRecord,
} from "./storage.js"

export interface MemoryStorageFaultHooks {
  readonly shouldFailBeforeCommit?: (input: {
    readonly expectedOffset: number
    readonly nextOffset: number
  }) => string | undefined
  readonly shouldFailAppend?: (commandId: string) => string | undefined
}

/**
 * Atomic copy-on-write in-memory RamaStorage with injectable fault hooks
 * for Property-Based Testing and Deterministic Simulation Testing.
 */
export function makeMemoryStorage(hooks: MemoryStorageFaultHooks = {}): RamaStorage {
  const depot: RawDepotRecord[] = []
  const commandIndex = new Map<string, RawDepotRecord>()

  let committedOffset = 0
  let generation = 1
  let pstates = new Map<string, Map<string, string>>()
  const outbox = new Map<string, OutboxIntentRecord>()

  const clonePStates = (
    source: ReadonlyMap<string, ReadonlyMap<string, string>>,
  ): Map<string, Map<string, string>> => {
    const result = new Map<string, Map<string, string>>()
    for (const [name, entries] of source) {
      result.set(name, new Map(entries))
    }
    return result
  }

  return {
    initialize: () => Effect.void,

    appendDepotRecord: ({ depot: depotName, commandId, payloadJson, appendedAtMs }) =>
      Effect.suspend(
        (): Effect.Effect<AppendResult, CommandIdConflictError | StorageFaultError> => {
          const fault = hooks.shouldFailAppend?.(commandId)
        if (fault !== undefined) {
          return Effect.fail(new StorageFaultError({ operation: "appendDepotRecord", message: fault }))
        }

        const existing = commandIndex.get(commandId)
        if (existing !== undefined) {
          if (existing.depot === depotName && existing.payloadJson === payloadJson) {
            return Effect.succeed<AppendResult>({
              offset: existing.offset,
              deduplicated: true,
            })
          }
          return Effect.fail(
            new CommandIdConflictError({
              depot: depotName,
              commandId,
              existingOffset: existing.offset,
            }),
          )
        }

        const record: RawDepotRecord = {
          offset: depot.length + 1,
          depot: depotName,
          commandId,
          payloadJson,
          appendedAtMs,
        }
        depot.push(record)
        commandIndex.set(commandId, record)
        return Effect.succeed<AppendResult>({
          offset: record.offset,
          deduplicated: false,
        })
      }),

    getLatestDepotOffset: () => Effect.sync(() => depot.length),

    readDepotRange: (afterOffset, limit) =>
      Effect.sync(() => {
        if (limit <= 0) return []
        return depot.slice(afterOffset, afterOffset + limit)
      }),

    getCommittedOffset: () => Effect.sync(() => committedOffset),

    readPStateEntry: (pstateName, key) =>
      Effect.sync(() => pstates.get(pstateName)?.get(key)),

    readPStateEntries: (pstateName) =>
      Effect.sync(() => new Map(pstates.get(pstateName) ?? [])),

    readCommittedSnapshot: () =>
      Effect.sync<CommittedSnapshot>(() => ({
        committedOffset,
        generation,
        pstates: clonePStates(pstates),
      })),

    commitMicrobatch: ({ expectedOffset, nextOffset, mutations, outboxIntents }) =>
      Effect.suspend((): Effect.Effect<void, StorageFaultError | OffsetOutOfRangeError> => {
        if (committedOffset !== expectedOffset) {
          return Effect.fail(
            new OffsetOutOfRangeError({
              expectedOffset,
              actualOffset: committedOffset,
            }),
          )
        }

        // Stage onto a copy so an injected pre-commit crash leaves committed state untouched.
        const stagedPStates = clonePStates(pstates)
        for (const mutation of mutations) {
          let table = stagedPStates.get(mutation.pstateName)
          if (table === undefined) {
            table = new Map<string, string>()
            stagedPStates.set(mutation.pstateName, table)
          }
          if (mutation.kind === "put") {
            table.set(mutation.key, mutation.valueJson)
          } else {
            table.delete(mutation.key)
          }
        }

        const stagedOutbox = new Map(outbox)
        for (const intent of outboxIntents) {
          if (!stagedOutbox.has(intent.idempotencyKey)) {
            stagedOutbox.set(intent.idempotencyKey, {
              ...intent,
              status: "PENDING",
              attempts: 0,
              lastError: null,
            })
          }
        }

        const fault = hooks.shouldFailBeforeCommit?.({ expectedOffset, nextOffset })
        if (fault !== undefined) {
          return Effect.fail(new StorageFaultError({ operation: "commitMicrobatch", message: fault }))
        }

        // Single atomic publication point.
        pstates = stagedPStates
        committedOffset = nextOffset
        outbox.clear()
        for (const [key, value] of stagedOutbox) {
          outbox.set(key, value)
        }
        return Effect.void
      }),

    commitRebuild: ({ targetOffset, pstates: rebuilt }) =>
      Effect.suspend(() => {
        if (targetOffset !== committedOffset) {
          return Effect.fail(
            new OffsetOutOfRangeError({
              expectedOffset: targetOffset,
              actualOffset: committedOffset,
            }),
          )
        }
        pstates = clonePStates(rebuilt)
        generation += 1
        return Effect.succeed(generation)
      }),

    listPendingOutboxIntents: () =>
      Effect.sync(() =>
        [...outbox.values()]
          .filter((intent) => intent.status === "PENDING")
          .sort((left, right) => left.sourceOffset - right.sourceOffset),
      ),

    listAllOutboxIntents: () =>
      Effect.sync(() =>
        [...outbox.values()].sort((left, right) => left.sourceOffset - right.sourceOffset),
      ),

    markOutboxCompleted: (idempotencyKey) =>
      Effect.sync(() => {
        const existing = outbox.get(idempotencyKey)
        if (existing !== undefined) {
          outbox.set(idempotencyKey, {
            ...existing,
            status: "COMPLETED",
            attempts: existing.attempts + 1,
            lastError: null,
          })
        }
      }),

    markOutboxFailed: (idempotencyKey, errorMessage, permanent) =>
      Effect.sync(() => {
        const existing = outbox.get(idempotencyKey)
        if (existing !== undefined) {
          outbox.set(idempotencyKey, {
            ...existing,
            status: permanent ? "FAILED" : "PENDING",
            attempts: existing.attempts + 1,
            lastError: errorMessage,
          })
        }
      }),
  }
}
