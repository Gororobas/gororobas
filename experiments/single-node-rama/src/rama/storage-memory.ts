import { Effect, Layer } from "effect"

import {
  CommandIdConflictError,
  type DepotOffset,
  type Generation,
  OffsetOutOfRangeError,
  StorageFaultError,
  asDepotOffset,
  asGeneration,
} from "./errors.js"
import {
  type AppendResult,
  type CommittedSnapshot,
  type OutboxWorkflowRecord,
  type PStateMutation,
  type PoisonRecord,
  RamaStorage,
  type RamaStorageService,
  type RawDepotRecord,
  type RawTableRow,
  SUBKEY_SEPARATOR,
  type StorageMeta,
} from "./storage.js"

export interface MemoryStorageFaultHooks {
  readonly shouldFailBeforeCommit?: (input: {
    readonly expectedOffset: DepotOffset
    readonly nextOffset: DepotOffset
  }) => string | undefined
  readonly shouldFailAppend?: (commandId: string) => string | undefined
  /** Optional offset stride/gap injector (default 1) to test SQLite AUTOINCREMENT gap resilience. */
  readonly nextOffsetGap?: () => number
}

interface GenerationState {
  readonly kv: Map<string, Map<string, string>>
  readonly tables: Map<string, Map<string, RawTableRow>>
}

const makeEmptyGen = (): GenerationState => ({
  kv: new Map(),
  tables: new Map(),
})

const cloneGen = (
  source: GenerationState,
  excludePStates?: ReadonlySet<string>,
): GenerationState => {
  const kv = new Map<string, Map<string, string>>()
  for (const [name, entries] of source.kv) {
    if (excludePStates?.has(name)) continue
    kv.set(name, new Map(entries))
  }
  const tables = new Map<string, Map<string, RawTableRow>>()
  for (const [name, rows] of source.tables) {
    if (excludePStates?.has(name)) continue
    tables.set(name, new Map(rows))
  }
  return { kv, tables }
}

const encodeCompositeKey = (partitionKey: string, subKey: string): string =>
  subKey === "" ? partitionKey : `${partitionKey}${SUBKEY_SEPARATOR}${subKey}`

const applyMutationsToGen = (gen: GenerationState, mutations: readonly PStateMutation[]) => {
  for (const mutation of mutations) {
    if (mutation.kind === "put" || mutation.kind === "delete") {
      let table = gen.kv.get(mutation.pstateName)
      if (table === undefined) {
        table = new Map<string, string>()
        gen.kv.set(mutation.pstateName, table)
      }
      const key = encodeCompositeKey(mutation.partitionKey, mutation.subKey)
      if (mutation.kind === "put") table.set(key, mutation.valueJson)
      else table.delete(key)
    } else {
      let table = gen.tables.get(mutation.pstateName)
      if (table === undefined) {
        table = new Map<string, RawTableRow>()
        gen.tables.set(mutation.pstateName, table)
      }
      if (mutation.kind === "upsertTableRow") {
        table.set(mutation.rowKey, {
          rowKey: mutation.rowKey,
          valueJson: mutation.valueJson,
          category: mutation.columns.category ?? null,
          priority: mutation.columns.priority ?? 0,
          sortKey: mutation.columns.sortKey ?? 0,
          searchText: mutation.columns.searchText ?? null,
        })
      } else {
        table.delete(mutation.rowKey)
      }
    }
  }
}

const compareStrings = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const sortTableRows = (rows: readonly RawTableRow[]): RawTableRow[] =>
  [...rows].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority
    if (a.sortKey !== b.sortKey) return a.sortKey - b.sortKey
    return compareStrings(a.rowKey, b.rowKey)
  })

/**
 * Atomic copy-on-write in-memory RamaStorage with full hybrid KV/Subindex/Table support,
 * gap-safe range reads, shadow generation backfill/rollback, and injectable fault hooks.
 */
export function makeMemoryStorage(
  hooks: MemoryStorageFaultHooks = {},
  topologyName = "default",
): RamaStorageService {
  const depot: RawDepotRecord[] = []
  const commandIndex = new Map<string, RawDepotRecord>()
  const poison: PoisonRecord[] = []

  let lastAssignedOffset = 0
  let committedOffset: DepotOffset = asDepotOffset(0)
  let activeGeneration: Generation = asGeneration(1)
  let previousGeneration: Generation | null = null
  let highestGeneration = 1
  const generations = new Map<number, GenerationState>([[1, makeEmptyGen()]])
  const outbox = new Map<string, OutboxWorkflowRecord>()

  const getGen = (gen?: Generation): GenerationState =>
    generations.get(gen ?? activeGeneration) ?? makeEmptyGen()

  return {
    topologyName,

    initialize: () => Effect.void,

    getMeta: () =>
      Effect.sync<StorageMeta>(() => ({
        committedOffset,
        activeGeneration,
        previousGeneration,
      })),

    appendDepotRecord: ({
      depot: depotName,
      schemaVersion,
      commandId,
      payloadJson,
      appendedAtMs,
      traceParent,
    }) =>
      Effect.suspend(
        (): Effect.Effect<AppendResult, CommandIdConflictError | StorageFaultError> => {
          const fault = hooks.shouldFailAppend?.(commandId)
          if (fault !== undefined) {
            return Effect.fail(
              new StorageFaultError({ operation: "appendDepotRecord", message: fault }),
            )
          }

          const existing = commandIndex.get(commandId)
          if (existing !== undefined) {
            if (
              existing.depot === depotName &&
              existing.schemaVersion === schemaVersion &&
              existing.payloadJson === payloadJson
            ) {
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

          const step = Math.max(1, hooks.nextOffsetGap?.() ?? 1)
          lastAssignedOffset += step
          const record: RawDepotRecord = {
            offset: asDepotOffset(lastAssignedOffset),
            depot: depotName,
            schemaVersion,
            commandId,
            payloadJson,
            appendedAtMs,
            traceParent,
          }
          depot.push(record)
          commandIndex.set(commandId, record)
          return Effect.succeed<AppendResult>({
            offset: record.offset,
            deduplicated: false,
          })
        },
      ),

    getLatestDepotOffset: () => Effect.sync(() => asDepotOffset(lastAssignedOffset)),

    readDepotRange: ({ afterOffset, limit, maxOffset, depotNames }) =>
      Effect.sync(() => {
        if (limit <= 0) return []
        const filterSet = depotNames !== undefined ? new Set(depotNames) : undefined
        const result: RawDepotRecord[] = []
        for (const record of depot) {
          if (record.offset <= afterOffset) continue
          if (maxOffset !== undefined && record.offset > maxOffset) break
          if (filterSet !== undefined && !filterSet.has(record.depot)) continue
          result.push(record)
          if (result.length >= limit) break
        }
        return result
      }),

    getCommittedOffset: () => Effect.sync(() => committedOffset),

    readEntry: (pstateName, partitionKey, subKey, generation) =>
      Effect.sync(() => {
        const key = encodeCompositeKey(partitionKey, subKey)
        return getGen(generation).kv.get(pstateName)?.get(key)
      }),

    readPartition: (pstateName, partitionKey, generation) =>
      Effect.sync(() => {
        const table = getGen(generation).kv.get(pstateName)
        if (table === undefined) return new Map<string, string>()
        const prefix = `${partitionKey}${SUBKEY_SEPARATOR}`
        const pairs: [string, string][] = []
        for (const [key, value] of table) {
          if (key.startsWith(prefix)) {
            pairs.push([key.slice(prefix.length), value])
          }
        }
        pairs.sort(([a], [b]) => compareStrings(a, b))
        return new Map(pairs)
      }),

    readAllEntries: (pstateName, generation) =>
      Effect.sync(() => {
        const table = getGen(generation).kv.get(pstateName)
        if (table === undefined) return new Map<string, string>()
        const sorted = [...table.entries()].sort(([a], [b]) => compareStrings(a, b))
        return new Map(sorted)
      }),

    readTableRow: (pstateName, rowKey, generation) =>
      Effect.sync(() => getGen(generation).tables.get(pstateName)?.get(rowKey)),

    queryTableRows: (pstateName, options, generation) =>
      Effect.sync(() => {
        const table = getGen(generation).tables.get(pstateName)
        if (table === undefined) return []
        let rows = [...table.values()]
        if (options?.category !== undefined) {
          rows = rows.filter((r) => r.category === options.category)
        }
        if (options?.searchContains !== undefined && options.searchContains.trim() !== "") {
          const needle = options.searchContains.trim().toLowerCase()
          rows = rows.filter((r) => (r.searchText ?? "").toLowerCase().includes(needle))
        }
        const sorted = sortTableRows(rows)
        const start = options?.offset ?? 0
        const end = options?.limit !== undefined ? start + options.limit : undefined
        return sorted.slice(start, end)
      }),

    readCommittedSnapshot: () =>
      Effect.sync<CommittedSnapshot>(() => {
        const current = getGen(activeGeneration)
        const pstates = new Map<string, Map<string, string>>()
        for (const [name, entries] of current.kv) {
          pstates.set(name, new Map([...entries.entries()].sort(([a], [b]) => compareStrings(a, b))))
        }
        const tables = new Map<string, Map<string, RawTableRow>>()
        for (const [name, rows] of current.tables) {
          tables.set(name, new Map([...rows.entries()].sort(([a], [b]) => compareStrings(a, b))))
        }
        return {
          committedOffset,
          generation: activeGeneration,
          previousGeneration,
          pstates,
          tables,
        }
      }),

    commitMicrobatch: ({
      expectedOffset,
      nextOffset,
      mutations,
      outboxWorkflows,
      poisonRecords = [],
    }) =>
      Effect.suspend((): Effect.Effect<void, StorageFaultError | OffsetOutOfRangeError> => {
        if (committedOffset !== expectedOffset) {
          return Effect.fail(
            new OffsetOutOfRangeError({
              expectedOffset,
              actualOffset: committedOffset,
            }),
          )
        }

        const fault = hooks.shouldFailBeforeCommit?.({ expectedOffset, nextOffset })
        if (fault !== undefined) {
          return Effect.fail(
            new StorageFaultError({ operation: "commitMicrobatch", message: fault }),
          )
        }

        // Copy-on-write staging for atomic commit
        const stagedGen = cloneGen(getGen(activeGeneration))
        applyMutationsToGen(stagedGen, mutations)

        const stagedOutbox = new Map(outbox)
        for (const wf of outboxWorkflows) {
          if (!stagedOutbox.has(wf.idempotencyKey)) {
            stagedOutbox.set(wf.idempotencyKey, {
              ...wf,
              status: "PENDING",
              attempts: 0,
              lastError: null,
            })
          }
        }

        // Single atomic publication point
        generations.set(activeGeneration, stagedGen)
        committedOffset = nextOffset
        outbox.clear()
        for (const [key, value] of stagedOutbox) {
          outbox.set(key, value)
        }
        for (const p of poisonRecords) {
          poison.push(p)
        }
        return Effect.void
      }),

    listPoisonRecords: () => Effect.sync(() => [...poison]),

    beginShadowGeneration: (options) =>
      Effect.sync(() => {
        highestGeneration += 1
        const shadowGen = asGeneration(highestGeneration)
        const base =
          options?.rebuildPStateNames !== undefined
            ? cloneGen(getGen(activeGeneration), options.rebuildPStateNames)
            : makeEmptyGen()
        generations.set(shadowGen, base)
        return shadowGen
      }),

    writeShadowChunk: ({ generation, mutations }) =>
      Effect.sync(() => {
        let gen = generations.get(generation)
        if (gen === undefined) {
          gen = makeEmptyGen()
          generations.set(generation, gen)
        }
        applyMutationsToGen(gen, mutations)
      }),

    swapActiveGeneration: ({ shadowGeneration, targetOffset, keepPreviousGeneration }) =>
      Effect.suspend(() => {
        if (committedOffset !== targetOffset) {
          return Effect.fail(
            new OffsetOutOfRangeError({
              expectedOffset: targetOffset,
              actualOffset: committedOffset,
            }),
          )
        }
        const oldGen = activeGeneration
        activeGeneration = shadowGeneration
        if (keepPreviousGeneration) {
          previousGeneration = oldGen
        } else {
          generations.delete(oldGen)
          previousGeneration = null
        }
        return Effect.succeed(activeGeneration)
      }),

    rollbackGeneration: () =>
      Effect.suspend(() => {
        if (previousGeneration === null || !generations.has(previousGeneration)) {
          return Effect.fail(
            new StorageFaultError({
              operation: "rollbackGeneration",
              message: "No previous generation retained for rollback.",
            }),
          )
        }
        const rolledBackTo = previousGeneration
        previousGeneration = activeGeneration
        activeGeneration = rolledBackTo
        return Effect.succeed(activeGeneration)
      }),

    purgeGeneration: (generation) =>
      Effect.sync(() => {
        if (generation !== activeGeneration) {
          generations.delete(generation)
          if (previousGeneration === generation) previousGeneration = null
        }
      }),

    listPendingOutboxWorkflows: () =>
      Effect.sync(() =>
        [...outbox.values()]
          .filter((wf) => wf.status === "PENDING")
          .sort((a, b) =>
            a.sourceOffset !== b.sourceOffset
              ? a.sourceOffset - b.sourceOffset
              : compareStrings(a.idempotencyKey, b.idempotencyKey),
          ),
      ),

    listAllOutboxWorkflows: () =>
      Effect.sync(() =>
        [...outbox.values()].sort((a, b) =>
          a.sourceOffset !== b.sourceOffset
            ? a.sourceOffset - b.sourceOffset
            : compareStrings(a.idempotencyKey, b.idempotencyKey),
        ),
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

export const makeMemoryStorageLayer = (
  hooks: MemoryStorageFaultHooks = {},
  topologyName = "default",
): Layer.Layer<RamaStorage> => Layer.succeed(RamaStorage, makeMemoryStorage(hooks, topologyName))
