import { TursoClient } from "@gororobas/effect-sql-turso"
import { Effect, String as EffectString } from "effect"
import { SqlClient } from "effect/sql"

import { CommandIdConflictError, OffsetOutOfRangeError, StorageFaultError } from "./errors.js"
import type {
  AppendResult,
  CommittedSnapshot,
  OutboxIntentRecord,
  RamaStorage,
  RawDepotRecord,
} from "./storage.js"

const mapSqlError =
  (operation: string) =>
  (cause: unknown): StorageFaultError =>
    new StorageFaultError({
      operation,
      message: cause instanceof Error ? cause.message : String(cause),
    })

export const makeTursoSqlLayer = (filename: string) =>
  TursoClient.layer({
    filename,
    readonly: false,
    transformResultNames: EffectString.snakeToCamel,
    transformQueryNames: EffectString.camelToSnake,
  })

/**
 * Durable ACID SQLite/Turso storage backend for Single-Node Rama.
 *
 * All microbatch PState writes, checkpoint advancement, and transactional trigger
 * outbox inserts execute inside one `sql.withTransaction(...)` block.
 * Versioned rebuilds populate `generation + 1` and flip `rama_meta.active_generation`
 * atomically inside a single transaction.
 */
export function makeTursoStorage(
  sql: SqlClient.SqlClient,
  topologyName = "default",
): RamaStorage {
  const getMeta = () =>
    sql<{ committedOffset: number; activeGeneration: number }>`
      SELECT committed_offset, active_generation
      FROM rama_meta
      WHERE topology_name = ${topologyName}
    `.pipe(
      Effect.map((rows) => rows[0] ?? { committedOffset: 0, activeGeneration: 1 }),
      Effect.mapError(mapSqlError("getMeta")),
    )

  return {
    initialize: () =>
      Effect.gen(function* () {
        yield* sql`
          CREATE TABLE IF NOT EXISTS rama_depot_records (
            offset INTEGER PRIMARY KEY AUTOINCREMENT,
            depot_name TEXT NOT NULL,
            command_id TEXT NOT NULL UNIQUE,
            payload_json TEXT NOT NULL,
            appended_at_ms INTEGER NOT NULL
          )
        `
        yield* sql`
          CREATE TABLE IF NOT EXISTS rama_meta (
            topology_name TEXT PRIMARY KEY,
            committed_offset INTEGER NOT NULL,
            active_generation INTEGER NOT NULL
          )
        `
        yield* sql`
          CREATE TABLE IF NOT EXISTS rama_pstate_entries (
            generation INTEGER NOT NULL,
            pstate_name TEXT NOT NULL,
            entry_key TEXT NOT NULL,
            value_json TEXT NOT NULL,
            PRIMARY KEY (generation, pstate_name, entry_key)
          )
        `
        yield* sql`
          CREATE TABLE IF NOT EXISTS rama_trigger_outbox (
            idempotency_key TEXT PRIMARY KEY,
            trigger_name TEXT NOT NULL,
            source_offset INTEGER NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL,
            attempts INTEGER NOT NULL,
            last_error TEXT
          )
        `
        yield* sql`
          INSERT OR IGNORE INTO rama_meta (topology_name, committed_offset, active_generation)
          VALUES (${topologyName}, 0, 1)
        `
      }).pipe(Effect.mapError(mapSqlError("initialize"))),

    appendDepotRecord: ({ depot, commandId, payloadJson, appendedAtMs }) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const existing = yield* sql<{
              offset: number
              depotName: string
              payloadJson: string
            }>`
              SELECT offset, depot_name, payload_json
              FROM rama_depot_records
              WHERE command_id = ${commandId}
            `
            const found = existing[0]
            if (found !== undefined) {
              if (found.depotName === depot && found.payloadJson === payloadJson) {
                return { offset: Number(found.offset), deduplicated: true } satisfies AppendResult
              }
              return yield* Effect.fail(
                new CommandIdConflictError({
                  depot,
                  commandId,
                  existingOffset: Number(found.offset),
                }),
              )
            }

            const inserted = yield* sql<{ offset: number }>`
              INSERT INTO rama_depot_records (depot_name, command_id, payload_json, appended_at_ms)
              VALUES (${depot}, ${commandId}, ${payloadJson}, ${appendedAtMs})
              RETURNING offset
            `
            const row = inserted[0]
            if (row === undefined) {
              return yield* Effect.fail(
                new StorageFaultError({
                  operation: "appendDepotRecord",
                  message: "INSERT did not return an offset",
                }),
              )
            }
            return { offset: Number(row.offset), deduplicated: false } satisfies AppendResult
          }),
        )
        .pipe(
          Effect.mapError((error) =>
            error._tag === "CommandIdConflictError" || error._tag === "StorageFaultError"
              ? error
              : mapSqlError("appendDepotRecord")(error),
          ),
        ),

    getLatestDepotOffset: () =>
      sql<{ maxOffset: number | null }>`
        SELECT MAX(offset) AS max_offset FROM rama_depot_records
      `.pipe(
        Effect.map((rows) => Number(rows[0]?.maxOffset ?? 0)),
        Effect.mapError(mapSqlError("getLatestDepotOffset")),
      ),

    readDepotRange: (afterOffset, limit) =>
      Effect.suspend(() => {
        if (limit <= 0) return Effect.succeed<readonly RawDepotRecord[]>([])
        return sql<{
          offset: number
          depotName: string
          commandId: string
          payloadJson: string
          appendedAtMs: number
        }>`
          SELECT offset, depot_name, command_id, payload_json, appended_at_ms
          FROM rama_depot_records
          WHERE offset > ${afterOffset}
          ORDER BY offset ASC
          LIMIT ${limit}
        `.pipe(
          Effect.map((rows): readonly RawDepotRecord[] =>
            rows.map((row) => ({
              offset: Number(row.offset),
              depot: row.depotName,
              commandId: row.commandId,
              payloadJson: row.payloadJson,
              appendedAtMs: Number(row.appendedAtMs),
            })),
          ),
          Effect.mapError(mapSqlError("readDepotRange")),
        )
      }),

    getCommittedOffset: () => getMeta().pipe(Effect.map((meta) => Number(meta.committedOffset))),

    readPStateEntry: (pstateName, key) =>
      Effect.gen(function* () {
        const meta = yield* getMeta()
        const rows = yield* sql<{ valueJson: string }>`
          SELECT value_json
          FROM rama_pstate_entries
          WHERE generation = ${meta.activeGeneration}
            AND pstate_name = ${pstateName}
            AND entry_key = ${key}
        `.pipe(Effect.mapError(mapSqlError("readPStateEntry")))
        return rows[0]?.valueJson
      }),

    readPStateEntries: (pstateName) =>
      Effect.gen(function* () {
        const meta = yield* getMeta()
        const rows = yield* sql<{ entryKey: string; valueJson: string }>`
          SELECT entry_key, value_json
          FROM rama_pstate_entries
          WHERE generation = ${meta.activeGeneration}
            AND pstate_name = ${pstateName}
        `.pipe(Effect.mapError(mapSqlError("readPStateEntries")))
        return new Map(rows.map((row) => [row.entryKey, row.valueJson]))
      }),

    readCommittedSnapshot: () =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const meta = yield* getMeta()
            const rows = yield* sql<{
              pstateName: string
              entryKey: string
              valueJson: string
            }>`
              SELECT pstate_name, entry_key, value_json
              FROM rama_pstate_entries
              WHERE generation = ${meta.activeGeneration}
            `
            const pstates = new Map<string, Map<string, string>>()
            for (const row of rows) {
              let table = pstates.get(row.pstateName)
              if (table === undefined) {
                table = new Map<string, string>()
                pstates.set(row.pstateName, table)
              }
              table.set(row.entryKey, row.valueJson)
            }
            return {
              committedOffset: Number(meta.committedOffset),
              generation: Number(meta.activeGeneration),
              pstates,
            } satisfies CommittedSnapshot
          }),
        )
        .pipe(
          Effect.mapError((error) =>
            error._tag === "StorageFaultError"
              ? error
              : mapSqlError("readCommittedSnapshot")(error),
          ),
        ),

    commitMicrobatch: ({ expectedOffset, nextOffset, mutations, outboxIntents }) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const metaRows = yield* sql<{ committedOffset: number; activeGeneration: number }>`
              SELECT committed_offset, active_generation
              FROM rama_meta
              WHERE topology_name = ${topologyName}
            `
            const meta = metaRows[0] ?? { committedOffset: 0, activeGeneration: 1 }
            const currentOffset = Number(meta.committedOffset)
            if (currentOffset !== expectedOffset) {
              return yield* Effect.fail(
                new OffsetOutOfRangeError({
                  expectedOffset,
                  actualOffset: currentOffset,
                }),
              )
            }

            const gen = Number(meta.activeGeneration)
            for (const mutation of mutations) {
              if (mutation.kind === "put") {
                yield* sql`
                  INSERT INTO rama_pstate_entries (generation, pstate_name, entry_key, value_json)
                  VALUES (${gen}, ${mutation.pstateName}, ${mutation.key}, ${mutation.valueJson})
                  ON CONFLICT (generation, pstate_name, entry_key)
                  DO UPDATE SET value_json = excluded.value_json
                `
              } else {
                yield* sql`
                  DELETE FROM rama_pstate_entries
                  WHERE generation = ${gen}
                    AND pstate_name = ${mutation.pstateName}
                    AND entry_key = ${mutation.key}
                `
              }
            }

            for (const intent of outboxIntents) {
              yield* sql`
                INSERT OR IGNORE INTO rama_trigger_outbox
                  (idempotency_key, trigger_name, source_offset, payload_json, status, attempts, last_error)
                VALUES
                  (${intent.idempotencyKey}, ${intent.triggerName}, ${intent.sourceOffset}, ${intent.payloadJson}, 'PENDING', 0, NULL)
              `
            }

            yield* sql`
              UPDATE rama_meta
              SET committed_offset = ${nextOffset}
              WHERE topology_name = ${topologyName}
            `
          }),
        )
        .pipe(
          Effect.mapError((error) =>
            error._tag === "OffsetOutOfRangeError"
              ? error
              : mapSqlError("commitMicrobatch")(error),
          ),
        ),

    commitRebuild: ({ targetOffset, pstates }) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const metaRows = yield* sql<{ committedOffset: number; activeGeneration: number }>`
              SELECT committed_offset, active_generation
              FROM rama_meta
              WHERE topology_name = ${topologyName}
            `
            const meta = metaRows[0] ?? { committedOffset: 0, activeGeneration: 1 }
            const currentOffset = Number(meta.committedOffset)
            if (currentOffset !== targetOffset) {
              return yield* Effect.fail(
                new OffsetOutOfRangeError({
                  expectedOffset: targetOffset,
                  actualOffset: currentOffset,
                }),
              )
            }

            const oldGen = Number(meta.activeGeneration)
            const newGen = oldGen + 1
            for (const [pstateName, entries] of pstates) {
              for (const [entryKey, valueJson] of entries) {
                yield* sql`
                  INSERT INTO rama_pstate_entries (generation, pstate_name, entry_key, value_json)
                  VALUES (${newGen}, ${pstateName}, ${entryKey}, ${valueJson})
                `
              }
            }

            yield* sql`
              UPDATE rama_meta
              SET active_generation = ${newGen}
              WHERE topology_name = ${topologyName}
            `
            yield* sql`
              DELETE FROM rama_pstate_entries
              WHERE generation = ${oldGen}
            `
            return newGen
          }),
        )
        .pipe(
          Effect.mapError((error) =>
            error._tag === "OffsetOutOfRangeError"
              ? error
              : mapSqlError("commitRebuild")(error),
          ),
        ),

    listPendingOutboxIntents: () =>
      sql<{
        idempotencyKey: string
        triggerName: string
        sourceOffset: number
        payloadJson: string
        status: "PENDING" | "COMPLETED" | "FAILED"
        attempts: number
        lastError: string | null
      }>`
        SELECT idempotency_key, trigger_name, source_offset, payload_json, status, attempts, last_error
        FROM rama_trigger_outbox
        WHERE status = 'PENDING'
        ORDER BY source_offset ASC
      `.pipe(
        Effect.map((rows): readonly OutboxIntentRecord[] =>
          rows.map((row) => ({
            ...row,
            sourceOffset: Number(row.sourceOffset),
            attempts: Number(row.attempts),
          })),
        ),
        Effect.mapError(mapSqlError("listPendingOutboxIntents")),
      ),

    listAllOutboxIntents: () =>
      sql<{
        idempotencyKey: string
        triggerName: string
        sourceOffset: number
        payloadJson: string
        status: "PENDING" | "COMPLETED" | "FAILED"
        attempts: number
        lastError: string | null
      }>`
        SELECT idempotency_key, trigger_name, source_offset, payload_json, status, attempts, last_error
        FROM rama_trigger_outbox
        ORDER BY source_offset ASC
      `.pipe(
        Effect.map((rows): readonly OutboxIntentRecord[] =>
          rows.map((row) => ({
            ...row,
            sourceOffset: Number(row.sourceOffset),
            attempts: Number(row.attempts),
          })),
        ),
        Effect.mapError(mapSqlError("listAllOutboxIntents")),
      ),

    markOutboxCompleted: (idempotencyKey) =>
      sql`
        UPDATE rama_trigger_outbox
        SET status = 'COMPLETED', attempts = attempts + 1, last_error = NULL
        WHERE idempotency_key = ${idempotencyKey}
      `.pipe(Effect.asVoid, Effect.mapError(mapSqlError("markOutboxCompleted"))),

    markOutboxFailed: (idempotencyKey, errorMessage, permanent) =>
      sql`
        UPDATE rama_trigger_outbox
        SET status = ${permanent ? "FAILED" : "PENDING"},
            attempts = attempts + 1,
            last_error = ${errorMessage}
        WHERE idempotency_key = ${idempotencyKey}
      `.pipe(Effect.asVoid, Effect.mapError(mapSqlError("markOutboxFailed"))),
  }
}
