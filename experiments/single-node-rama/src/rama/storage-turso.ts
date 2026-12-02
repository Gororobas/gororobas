import { TursoClient } from "@gororobas/effect-sql-turso"
import { Effect, Layer, Schema, String as EffectString } from "effect"
import { SqlClient, SqlSchema } from "effect/sql"

import {
  CommandIdConflictError,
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
  type TableQueryOptions,
} from "./storage.js"

const formatSqlCause = (cause: unknown): string => {
  if (cause !== null && typeof cause === "object") {
    const rec = cause as { readonly reason?: unknown; readonly message?: unknown }
    if (rec.reason !== null && typeof rec.reason === "object") {
      const reason = rec.reason as { readonly cause?: unknown; readonly message?: unknown }
      if (reason.cause instanceof Error) {
        return `${String(reason.message ?? rec.message ?? "SQL error")}: ${reason.cause.message}`
      }
      if (typeof reason.message === "string") {
        return reason.message
      }
    }
    if (typeof rec.message === "string") {
      return rec.message
    }
  }
  return cause instanceof Error ? cause.message : String(cause)
}

const mapSqlError =
  (operation: string) =>
  (cause: unknown): StorageFaultError =>
    new StorageFaultError({
      operation,
      message: formatSqlCause(cause),
    })

export const makeTursoSqlLayer = (filename: string, options?: { readonly readonly?: boolean }) =>
  TursoClient.layer({
    filename,
    readonly: options?.readonly ?? false,
    transformResultNames: EffectString.snakeToCamel,
    transformQueryNames: EffectString.camelToSnake,
  })

// ─── SqlSchema Row Codecs ─────────────────────────────────────────────────────

const MetaRowSchema = Schema.Struct({
  committedOffset: Schema.Number,
  activeGeneration: Schema.Number,
  previousGeneration: Schema.NullOr(Schema.Number),
  highestGeneration: Schema.Number,
})

const DepotRowSchema = Schema.Struct({
  offset: Schema.Number,
  depotName: Schema.String,
  schemaVersion: Schema.Number,
  commandId: Schema.String,
  payloadJson: Schema.String,
  appendedAtMs: Schema.Number,
  traceParent: Schema.NullOr(Schema.String),
})

const OutboxRowSchema = Schema.Struct({
  idempotencyKey: Schema.String,
  workflowName: Schema.String,
  sourceOffset: Schema.Number,
  payloadJson: Schema.String,
  traceParent: Schema.NullOr(Schema.String),
  status: Schema.Literals(["PENDING", "COMPLETED", "FAILED"]),
  attempts: Schema.Number,
  lastError: Schema.NullOr(Schema.String),
})

const PoisonRowSchema = Schema.Struct({
  offset: Schema.Number,
  depotName: Schema.String,
  commandId: Schema.String,
  errorMessage: Schema.String,
  quarantinedAtMs: Schema.Number,
})

const TableRowSchema = Schema.Struct({
  rowKey: Schema.String,
  valueJson: Schema.String,
  category: Schema.NullOr(Schema.String),
  priority: Schema.Number,
  sortKey: Schema.Number,
  searchText: Schema.NullOr(Schema.String),
})

export interface TursoStorageOptions {
  readonly topologyName?: string
  /**
   * Optional dedicated read-only `SqlClient` connection (WAL mode) so HTTP reads
   * never serialize behind microbatch writes on the writer's `Semaphore.make(1)`.
   */
  readonly readSql?: SqlClient.SqlClient
}

/**
 * Durable ACID SQLite/Turso hybrid storage backend for Single-Node Rama:
 * - Strictly scoped by `topology_name` across ALL 6 tables (zero cross-topology interference).
 * - Subindexed B-tree KV table `(topology_name, generation, pstate_name, partition_key, sub_key)`.
 * - Structured indexed table `rama_table_rows` for paginated, priority-sorted, filterable projections.
 * - Single-statement `active_generation` subqueries on every read (eliminates read-vs-rebuild race).
 * - Bounded `offset <= maxOffset` depot reads (immune to SQLite AUTOINCREMENT gaps).
 * - Non-blocking chunked shadow generation backfill + retained `previous_generation` instant rollback.
 */
export function makeTursoStorage(
  writeSql: SqlClient.SqlClient,
  options: TursoStorageOptions | string = {},
): RamaStorageService {
  const topologyName =
    typeof options === "string" ? options : (options.topologyName ?? "default")
  const readSql = typeof options === "string" ? writeSql : (options.readSql ?? writeSql)

  const queryMeta = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: MetaRowSchema,
    execute: (topo) => writeSql`
      SELECT committed_offset, active_generation, previous_generation, highest_generation
      FROM rama_meta
      WHERE topology_name = ${topo}
    `,
  })

  const queryPendingOutbox = SqlSchema.findAll({
    Request: Schema.String,
    Result: OutboxRowSchema,
    execute: (topo) => readSql`
      SELECT idempotency_key, workflow_name, source_offset, payload_json, trace_parent, status, attempts, last_error
      FROM rama_workflow_outbox
      WHERE topology_name = ${topo} AND status = 'PENDING'
      ORDER BY source_offset ASC, idempotency_key ASC
    `,
  })

  const queryAllOutbox = SqlSchema.findAll({
    Request: Schema.String,
    Result: OutboxRowSchema,
    execute: (topo) => readSql`
      SELECT idempotency_key, workflow_name, source_offset, payload_json, trace_parent, status, attempts, last_error
      FROM rama_workflow_outbox
      WHERE topology_name = ${topo}
      ORDER BY source_offset ASC, idempotency_key ASC
    `,
  })

  const queryPoison = SqlSchema.findAll({
    Request: Schema.String,
    Result: PoisonRowSchema,
    execute: (topo) => readSql`
      SELECT offset, depot_name, command_id, error_message, quarantined_at_ms
      FROM rama_poison_records
      WHERE topology_name = ${topo}
      ORDER BY offset ASC
    `,
  })

  const readMetaInternal = () =>
    queryMeta(topologyName).pipe(
      Effect.map((opt) =>
        opt._tag === "Some"
          ? {
              committedOffset: asDepotOffset(Number(opt.value.committedOffset)),
              activeGeneration: asGeneration(Number(opt.value.activeGeneration)),
              previousGeneration:
                opt.value.previousGeneration !== null
                  ? asGeneration(Number(opt.value.previousGeneration))
                  : null,
              highestGeneration: Number(opt.value.highestGeneration),
            }
          : {
              committedOffset: asDepotOffset(0),
              activeGeneration: asGeneration(1),
              previousGeneration: null,
              highestGeneration: 1,
            },
      ),
      Effect.mapError(mapSqlError("getMeta")),
    )

  const applyMutationsInTx = (gen: number, mutations: readonly PStateMutation[]) =>
    Effect.gen(function* () {
      for (const mutation of mutations) {
        if (mutation.kind === "put") {
          yield* writeSql`
            INSERT INTO rama_pstate_entries (topology_name, generation, pstate_name, partition_key, sub_key, value_json)
            VALUES (${topologyName}, ${gen}, ${mutation.pstateName}, ${mutation.partitionKey}, ${mutation.subKey}, ${mutation.valueJson})
            ON CONFLICT (topology_name, generation, pstate_name, partition_key, sub_key)
            DO UPDATE SET value_json = excluded.value_json
          `
        } else if (mutation.kind === "delete") {
          yield* writeSql`
            DELETE FROM rama_pstate_entries
            WHERE topology_name = ${topologyName}
              AND generation = ${gen}
              AND pstate_name = ${mutation.pstateName}
              AND partition_key = ${mutation.partitionKey}
              AND sub_key = ${mutation.subKey}
          `
        } else if (mutation.kind === "upsertTableRow") {
          yield* writeSql`
            INSERT INTO rama_table_rows (topology_name, generation, pstate_name, row_key, category, priority, sort_key, search_text, value_json)
            VALUES (
              ${topologyName},
              ${gen},
              ${mutation.pstateName},
              ${mutation.rowKey},
              ${mutation.columns.category ?? null},
              ${mutation.columns.priority ?? 0},
              ${mutation.columns.sortKey ?? 0},
              ${mutation.columns.searchText ?? null},
              ${mutation.valueJson}
            )
            ON CONFLICT (topology_name, generation, pstate_name, row_key)
            DO UPDATE SET
              category = excluded.category,
              priority = excluded.priority,
              sort_key = excluded.sort_key,
              search_text = excluded.search_text,
              value_json = excluded.value_json
          `
        } else {
          yield* writeSql`
            DELETE FROM rama_table_rows
            WHERE topology_name = ${topologyName}
              AND generation = ${gen}
              AND pstate_name = ${mutation.pstateName}
              AND row_key = ${mutation.rowKey}
          `
        }
      }
    })

  return {
    topologyName,

    initialize: () =>
      Effect.gen(function* () {
        // Best-effort busy_timeout pragma for multi-connection WAL deployments.
        yield* writeSql`PRAGMA busy_timeout = 5000`.pipe(Effect.ignore)

        yield* writeSql`
          CREATE TABLE IF NOT EXISTS rama_depot_records (
            offset INTEGER PRIMARY KEY AUTOINCREMENT,
            topology_name TEXT NOT NULL,
            depot_name TEXT NOT NULL,
            schema_version INTEGER NOT NULL DEFAULT 1,
            command_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            appended_at_ms INTEGER NOT NULL,
            trace_parent TEXT,
            UNIQUE (topology_name, command_id)
          )
        `
        yield* writeSql`
          CREATE INDEX IF NOT EXISTS idx_rama_depot_topo_name_offset
          ON rama_depot_records (topology_name, depot_name, offset)
        `
        yield* writeSql`
          CREATE INDEX IF NOT EXISTS idx_rama_depot_topo_offset
          ON rama_depot_records (topology_name, offset)
        `
        yield* writeSql`
          CREATE TABLE IF NOT EXISTS rama_meta (
            topology_name TEXT PRIMARY KEY,
            committed_offset INTEGER NOT NULL,
            active_generation INTEGER NOT NULL,
            previous_generation INTEGER,
            highest_generation INTEGER NOT NULL
          )
        `
        yield* writeSql`
          CREATE TABLE IF NOT EXISTS rama_pstate_entries (
            topology_name TEXT NOT NULL,
            generation INTEGER NOT NULL,
            pstate_name TEXT NOT NULL,
            partition_key TEXT NOT NULL,
            sub_key TEXT NOT NULL,
            value_json TEXT NOT NULL,
            PRIMARY KEY (topology_name, generation, pstate_name, partition_key, sub_key)
          )
        `
        yield* writeSql`
          CREATE TABLE IF NOT EXISTS rama_table_rows (
            topology_name TEXT NOT NULL,
            generation INTEGER NOT NULL,
            pstate_name TEXT NOT NULL,
            row_key TEXT NOT NULL,
            category TEXT,
            priority INTEGER NOT NULL DEFAULT 0,
            sort_key INTEGER NOT NULL DEFAULT 0,
            search_text TEXT,
            value_json TEXT NOT NULL,
            PRIMARY KEY (topology_name, generation, pstate_name, row_key)
          )
        `
        yield* writeSql`
          CREATE INDEX IF NOT EXISTS idx_rama_table_rows_order
          ON rama_table_rows (topology_name, generation, pstate_name, priority, sort_key, row_key)
        `
        yield* writeSql`
          CREATE INDEX IF NOT EXISTS idx_rama_table_rows_category
          ON rama_table_rows (topology_name, generation, pstate_name, category, priority, sort_key, row_key)
        `
        yield* writeSql`
          CREATE TABLE IF NOT EXISTS rama_workflow_outbox (
            topology_name TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            workflow_name TEXT NOT NULL,
            source_offset INTEGER NOT NULL,
            payload_json TEXT NOT NULL,
            trace_parent TEXT,
            status TEXT NOT NULL,
            attempts INTEGER NOT NULL,
            last_error TEXT,
            PRIMARY KEY (topology_name, idempotency_key)
          )
        `
        yield* writeSql`
          CREATE INDEX IF NOT EXISTS idx_rama_outbox_pending
          ON rama_workflow_outbox (topology_name, status, source_offset)
        `
        yield* writeSql`
          CREATE TABLE IF NOT EXISTS rama_poison_records (
            topology_name TEXT NOT NULL,
            offset INTEGER NOT NULL,
            depot_name TEXT NOT NULL,
            command_id TEXT NOT NULL,
            error_message TEXT NOT NULL,
            quarantined_at_ms INTEGER NOT NULL,
            PRIMARY KEY (topology_name, offset)
          )
        `
        yield* writeSql`
          INSERT OR IGNORE INTO rama_meta (topology_name, committed_offset, active_generation, previous_generation, highest_generation)
          VALUES (${topologyName}, 0, 1, NULL, 1)
        `
      }).pipe(Effect.mapError(mapSqlError("initialize"))),

    getMeta: () =>
      readMetaInternal().pipe(
        Effect.map(({ committedOffset, activeGeneration, previousGeneration }) => ({
          committedOffset,
          activeGeneration,
          previousGeneration,
        })),
      ),

    appendDepotRecord: ({
      depot,
      schemaVersion,
      commandId,
      payloadJson,
      appendedAtMs,
      traceParent,
    }) =>
      writeSql
        .withTransaction(
          Effect.gen(function* () {
            const existing = yield* writeSql<{
              offset: number
              depotName: string
              schemaVersion: number
              payloadJson: string
            }>`
              SELECT offset, depot_name, schema_version, payload_json
              FROM rama_depot_records
              WHERE topology_name = ${topologyName} AND command_id = ${commandId}
            `
            const found = existing[0]
            if (found !== undefined) {
              if (
                found.depotName === depot &&
                Number(found.schemaVersion) === schemaVersion &&
                found.payloadJson === payloadJson
              ) {
                return {
                  offset: asDepotOffset(Number(found.offset)),
                  deduplicated: true,
                } satisfies AppendResult
              }
              return yield* Effect.fail(
                new CommandIdConflictError({
                  depot,
                  commandId,
                  existingOffset: Number(found.offset),
                }),
              )
            }

            const inserted = yield* writeSql<{ offset: number }>`
              INSERT INTO rama_depot_records (topology_name, depot_name, schema_version, command_id, payload_json, appended_at_ms, trace_parent)
              VALUES (${topologyName}, ${depot}, ${schemaVersion}, ${commandId}, ${payloadJson}, ${appendedAtMs}, ${traceParent})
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
            return {
              offset: asDepotOffset(Number(row.offset)),
              deduplicated: false,
            } satisfies AppendResult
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
      readSql<{ maxOffset: number | null }>`
        SELECT MAX(offset) AS max_offset
        FROM rama_depot_records
        WHERE topology_name = ${topologyName}
      `.pipe(
        Effect.map((rows) => asDepotOffset(Number(rows[0]?.maxOffset ?? 0))),
        Effect.mapError(mapSqlError("getLatestDepotOffset")),
      ),

    readDepotRange: ({ afterOffset, limit, maxOffset, depotNames }) =>
      Effect.suspend(() => {
        if (limit <= 0) return Effect.succeed<readonly RawDepotRecord[]>([])
        const upperBound = maxOffset ?? Number.MAX_SAFE_INTEGER
        const rowsEffect =
          depotNames !== undefined && depotNames.length > 0
            ? readSql`
                SELECT offset, depot_name, schema_version, command_id, payload_json, appended_at_ms, trace_parent
                FROM rama_depot_records
                WHERE topology_name = ${topologyName}
                  AND offset > ${afterOffset}
                  AND offset <= ${upperBound}
                  AND ${readSql.in("depot_name", depotNames)}
                ORDER BY offset ASC
                LIMIT ${limit}
              `
            : readSql`
                SELECT offset, depot_name, schema_version, command_id, payload_json, appended_at_ms, trace_parent
                FROM rama_depot_records
                WHERE topology_name = ${topologyName}
                  AND offset > ${afterOffset}
                  AND offset <= ${upperBound}
                ORDER BY offset ASC
                LIMIT ${limit}
              `
        return rowsEffect.pipe(
          Effect.flatMap((rows) => Schema.decodeUnknownEffect(Schema.Array(DepotRowSchema))(rows)),
          Effect.map((rows): readonly RawDepotRecord[] =>
            rows.map((row) => ({
              offset: asDepotOffset(Number(row.offset)),
              depot: row.depotName,
              schemaVersion: Number(row.schemaVersion),
              commandId: row.commandId,
              payloadJson: row.payloadJson,
              appendedAtMs: Number(row.appendedAtMs),
              traceParent: row.traceParent,
            })),
          ),
          Effect.mapError(mapSqlError("readDepotRange")),
        )
      }),

    getCommittedOffset: () => readMetaInternal().pipe(Effect.map((meta) => meta.committedOffset)),

    // Single-statement subquery eliminates the non-transactional getMeta + SELECT race during rebuilds!
    readEntry: (pstateName, partitionKey, subKey, generation) =>
      (generation !== undefined
        ? readSql<{ valueJson: string }>`
            SELECT value_json
            FROM rama_pstate_entries
            WHERE topology_name = ${topologyName}
              AND generation = ${generation}
              AND pstate_name = ${pstateName}
              AND partition_key = ${partitionKey}
              AND sub_key = ${subKey}
          `
        : readSql<{ valueJson: string }>`
            SELECT value_json
            FROM rama_pstate_entries
            WHERE topology_name = ${topologyName}
              AND generation = (SELECT active_generation FROM rama_meta WHERE topology_name = ${topologyName})
              AND pstate_name = ${pstateName}
              AND partition_key = ${partitionKey}
              AND sub_key = ${subKey}
          `
      ).pipe(
        Effect.map((rows) => rows[0]?.valueJson),
        Effect.mapError(mapSqlError("readEntry")),
      ),

    readPartition: (pstateName, partitionKey, generation) =>
      (generation !== undefined
        ? readSql<{ subKey: string; valueJson: string }>`
            SELECT sub_key, value_json
            FROM rama_pstate_entries
            WHERE topology_name = ${topologyName}
              AND generation = ${generation}
              AND pstate_name = ${pstateName}
              AND partition_key = ${partitionKey}
            ORDER BY sub_key ASC
          `
        : readSql<{ subKey: string; valueJson: string }>`
            SELECT sub_key, value_json
            FROM rama_pstate_entries
            WHERE topology_name = ${topologyName}
              AND generation = (SELECT active_generation FROM rama_meta WHERE topology_name = ${topologyName})
              AND pstate_name = ${pstateName}
              AND partition_key = ${partitionKey}
            ORDER BY sub_key ASC
          `
      ).pipe(
        Effect.map((rows) => new Map(rows.map((row) => [row.subKey, row.valueJson]))),
        Effect.mapError(mapSqlError("readPartition")),
      ),

    readAllEntries: (pstateName, generation) =>
      (generation !== undefined
        ? readSql<{ partitionKey: string; subKey: string; valueJson: string }>`
            SELECT partition_key, sub_key, value_json
            FROM rama_pstate_entries
            WHERE topology_name = ${topologyName}
              AND generation = ${generation}
              AND pstate_name = ${pstateName}
            ORDER BY partition_key ASC, sub_key ASC
          `
        : readSql<{ partitionKey: string; subKey: string; valueJson: string }>`
            SELECT partition_key, sub_key, value_json
            FROM rama_pstate_entries
            WHERE topology_name = ${topologyName}
              AND generation = (SELECT active_generation FROM rama_meta WHERE topology_name = ${topologyName})
              AND pstate_name = ${pstateName}
            ORDER BY partition_key ASC, sub_key ASC
          `
      ).pipe(
        Effect.map(
          (rows) =>
            new Map(
              rows.map((row) => [
                row.subKey === ""
                  ? row.partitionKey
                  : `${row.partitionKey}${SUBKEY_SEPARATOR}${row.subKey}`,
                row.valueJson,
              ]),
            ),
        ),
        Effect.mapError(mapSqlError("readAllEntries")),
      ),

    readTableRow: (pstateName, rowKey, generation) =>
      (generation !== undefined
        ? readSql`
            SELECT row_key, value_json, category, priority, sort_key, search_text
            FROM rama_table_rows
            WHERE topology_name = ${topologyName}
              AND generation = ${generation}
              AND pstate_name = ${pstateName}
              AND row_key = ${rowKey}
          `
        : readSql`
            SELECT row_key, value_json, category, priority, sort_key, search_text
            FROM rama_table_rows
            WHERE topology_name = ${topologyName}
              AND generation = (SELECT active_generation FROM rama_meta WHERE topology_name = ${topologyName})
              AND pstate_name = ${pstateName}
              AND row_key = ${rowKey}
          `
      ).pipe(
        Effect.flatMap((rows) => Schema.decodeUnknownEffect(Schema.Array(TableRowSchema))(rows)),
        Effect.map((rows): RawTableRow | undefined => rows[0]),
        Effect.mapError(mapSqlError("readTableRow")),
      ),

    queryTableRows: (pstateName, queryOptions?: TableQueryOptions, generation?: Generation) =>
      Effect.gen(function* () {
        const limit = queryOptions?.limit ?? 1_000_000
        const offset = queryOptions?.offset ?? 0
        const category = queryOptions?.category
        const search = queryOptions?.searchContains?.trim()
        const likePattern = search !== undefined && search !== "" ? `%${search.toLowerCase()}%` : undefined

        const genFilter =
          generation !== undefined
            ? readSql`generation = ${generation}`
            : readSql`generation = (SELECT active_generation FROM rama_meta WHERE topology_name = ${topologyName})`

        const conditions = [
          readSql`topology_name = ${topologyName}`,
          genFilter,
          readSql`pstate_name = ${pstateName}`,
        ]
        if (category !== undefined) {
          conditions.push(readSql`category = ${category}`)
        }
        if (likePattern !== undefined) {
          conditions.push(readSql`LOWER(COALESCE(search_text, '')) LIKE ${likePattern}`)
        }

        const raw = yield* readSql`
          SELECT row_key, value_json, category, priority, sort_key, search_text
          FROM rama_table_rows
          WHERE ${readSql.and(conditions)}
          ORDER BY priority ASC, sort_key ASC, row_key ASC
          LIMIT ${limit} OFFSET ${offset}
        `
        return yield* Schema.decodeUnknownEffect(Schema.Array(TableRowSchema))(raw)
      }).pipe(Effect.mapError(mapSqlError("queryTableRows"))),

    readCommittedSnapshot: () =>
      readSql
        .withTransaction(
          Effect.gen(function* () {
            const metaRows = yield* readSql`
              SELECT committed_offset, active_generation, previous_generation, highest_generation
              FROM rama_meta
              WHERE topology_name = ${topologyName}
            `
            const decodedMeta = yield* Schema.decodeUnknownEffect(Schema.Array(MetaRowSchema))(
              metaRows,
            )
            const meta = decodedMeta[0] ?? {
              committedOffset: 0,
              activeGeneration: 1,
              previousGeneration: null,
              highestGeneration: 1,
            }

            const kvRows = yield* readSql<{
              pstateName: string
              partitionKey: string
              subKey: string
              valueJson: string
            }>`
              SELECT pstate_name, partition_key, sub_key, value_json
              FROM rama_pstate_entries
              WHERE topology_name = ${topologyName} AND generation = ${meta.activeGeneration}
              ORDER BY pstate_name ASC, partition_key ASC, sub_key ASC
            `
            const pstates = new Map<string, Map<string, string>>()
            for (const row of kvRows) {
              let table = pstates.get(row.pstateName)
              if (table === undefined) {
                table = new Map<string, string>()
                pstates.set(row.pstateName, table)
              }
              const key =
                row.subKey === ""
                  ? row.partitionKey
                  : `${row.partitionKey}${SUBKEY_SEPARATOR}${row.subKey}`
              table.set(key, row.valueJson)
            }

            const rawTables = yield* readSql<{
              pstateName: string
              rowKey: string
              valueJson: string
              category: string | null
              priority: number
              sortKey: number
              searchText: string | null
            }>`
              SELECT pstate_name, row_key, value_json, category, priority, sort_key, search_text
              FROM rama_table_rows
              WHERE topology_name = ${topologyName} AND generation = ${meta.activeGeneration}
              ORDER BY pstate_name ASC, row_key ASC
            `
            const tables = new Map<string, Map<string, RawTableRow>>()
            for (const row of rawTables) {
              let table = tables.get(row.pstateName)
              if (table === undefined) {
                table = new Map<string, RawTableRow>()
                tables.set(row.pstateName, table)
              }
              table.set(row.rowKey, {
                rowKey: row.rowKey,
                valueJson: row.valueJson,
                category: row.category,
                priority: Number(row.priority),
                sortKey: Number(row.sortKey),
                searchText: row.searchText,
              })
            }

            return {
              committedOffset: asDepotOffset(Number(meta.committedOffset)),
              generation: asGeneration(Number(meta.activeGeneration)),
              previousGeneration:
                meta.previousGeneration !== null
                  ? asGeneration(Number(meta.previousGeneration))
                  : null,
              pstates,
              tables,
            } satisfies CommittedSnapshot
          }),
        )
        .pipe(Effect.mapError(mapSqlError("readCommittedSnapshot"))),

    commitMicrobatch: ({
      expectedOffset,
      nextOffset,
      mutations,
      outboxWorkflows,
      poisonRecords = [],
    }) =>
      writeSql
        .withTransaction(
          Effect.gen(function* () {
            const meta = yield* readMetaInternal()
            if (meta.committedOffset !== expectedOffset) {
              return yield* Effect.fail(
                new OffsetOutOfRangeError({
                  expectedOffset,
                  actualOffset: meta.committedOffset,
                }),
              )
            }

            yield* applyMutationsInTx(meta.activeGeneration, mutations)

            for (const wf of outboxWorkflows) {
              yield* writeSql`
                INSERT OR IGNORE INTO rama_workflow_outbox
                  (topology_name, idempotency_key, workflow_name, source_offset, payload_json, trace_parent, status, attempts, last_error)
                VALUES
                  (${topologyName}, ${wf.idempotencyKey}, ${wf.workflowName}, ${wf.sourceOffset}, ${wf.payloadJson}, ${wf.traceParent}, 'PENDING', 0, NULL)
              `
            }

            for (const p of poisonRecords) {
              yield* writeSql`
                INSERT OR IGNORE INTO rama_poison_records
                  (topology_name, offset, depot_name, command_id, error_message, quarantined_at_ms)
                VALUES
                  (${topologyName}, ${p.offset}, ${p.depot}, ${p.commandId}, ${p.errorMessage}, ${p.quarantinedAtMs})
              `
            }

            yield* writeSql`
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

    listPoisonRecords: () =>
      queryPoison(topologyName).pipe(
        Effect.map((rows): readonly PoisonRecord[] =>
          rows.map((row) => ({
            offset: asDepotOffset(Number(row.offset)),
            depot: row.depotName,
            commandId: row.commandId,
            errorMessage: row.errorMessage,
            quarantinedAtMs: Number(row.quarantinedAtMs),
          })),
        ),
        Effect.mapError(mapSqlError("listPoisonRecords")),
      ),

    beginShadowGeneration: (options) =>
      writeSql
        .withTransaction(
          Effect.gen(function* () {
            const meta = yield* readMetaInternal()
            const shadowGen = meta.highestGeneration + 1
            yield* writeSql`
              UPDATE rama_meta
              SET highest_generation = ${shadowGen}
              WHERE topology_name = ${topologyName}
            `
            if (options?.rebuildPStateNames !== undefined) {
              const excluded = [...options.rebuildPStateNames]
              if (excluded.length === 0) {
                yield* writeSql`
                  INSERT INTO rama_pstate_entries (topology_name, generation, pstate_name, partition_key, sub_key, value_json)
                  SELECT topology_name, ${shadowGen}, pstate_name, partition_key, sub_key, value_json
                  FROM rama_pstate_entries
                  WHERE topology_name = ${topologyName} AND generation = ${meta.activeGeneration}
                `
                yield* writeSql`
                  INSERT INTO rama_table_rows (topology_name, generation, pstate_name, row_key, category, priority, sort_key, search_text, value_json)
                  SELECT topology_name, ${shadowGen}, pstate_name, row_key, category, priority, sort_key, search_text, value_json
                  FROM rama_table_rows
                  WHERE topology_name = ${topologyName} AND generation = ${meta.activeGeneration}
                `
              } else {
                yield* writeSql`
                  INSERT INTO rama_pstate_entries (topology_name, generation, pstate_name, partition_key, sub_key, value_json)
                  SELECT topology_name, ${shadowGen}, pstate_name, partition_key, sub_key, value_json
                  FROM rama_pstate_entries
                  WHERE topology_name = ${topologyName}
                    AND generation = ${meta.activeGeneration}
                    AND NOT (${writeSql.in("pstate_name", excluded)})
                `
                yield* writeSql`
                  INSERT INTO rama_table_rows (topology_name, generation, pstate_name, row_key, category, priority, sort_key, search_text, value_json)
                  SELECT topology_name, ${shadowGen}, pstate_name, row_key, category, priority, sort_key, search_text, value_json
                  FROM rama_table_rows
                  WHERE topology_name = ${topologyName}
                    AND generation = ${meta.activeGeneration}
                    AND NOT (${writeSql.in("pstate_name", excluded)})
                `
              }
            }
            return asGeneration(shadowGen)
          }),
        )
        .pipe(Effect.mapError(mapSqlError("beginShadowGeneration"))),

    writeShadowChunk: ({ generation, mutations }) =>
      writeSql
        .withTransaction(applyMutationsInTx(generation, mutations))
        .pipe(Effect.mapError(mapSqlError("writeShadowChunk"))),

    swapActiveGeneration: ({ shadowGeneration, targetOffset, keepPreviousGeneration }) =>
      writeSql
        .withTransaction(
          Effect.gen(function* () {
            const meta = yield* readMetaInternal()
            if (meta.committedOffset !== targetOffset) {
              return yield* Effect.fail(
                new OffsetOutOfRangeError({
                  expectedOffset: targetOffset,
                  actualOffset: meta.committedOffset,
                }),
              )
            }
            const oldGen = meta.activeGeneration
            yield* writeSql`
              UPDATE rama_meta
              SET active_generation = ${shadowGeneration},
                  previous_generation = ${keepPreviousGeneration ? oldGen : null}
              WHERE topology_name = ${topologyName}
            `
            if (!keepPreviousGeneration) {
              yield* writeSql`
                DELETE FROM rama_pstate_entries
                WHERE topology_name = ${topologyName} AND generation = ${oldGen}
              `
              yield* writeSql`
                DELETE FROM rama_table_rows
                WHERE topology_name = ${topologyName} AND generation = ${oldGen}
              `
            }
            return shadowGeneration
          }),
        )
        .pipe(
          Effect.mapError((error) =>
            error._tag === "OffsetOutOfRangeError"
              ? error
              : mapSqlError("swapActiveGeneration")(error),
          ),
        ),

    rollbackGeneration: () =>
      writeSql
        .withTransaction(
          Effect.gen(function* () {
            const meta = yield* readMetaInternal()
            if (meta.previousGeneration === null) {
              return yield* Effect.fail(
                new StorageFaultError({
                  operation: "rollbackGeneration",
                  message: "No previous generation retained for rollback.",
                }),
              )
            }
            const rolledBackTo = meta.previousGeneration
            yield* writeSql`
              UPDATE rama_meta
              SET active_generation = ${rolledBackTo},
                  previous_generation = ${meta.activeGeneration}
              WHERE topology_name = ${topologyName}
            `
            return rolledBackTo
          }),
        )
        .pipe(
          Effect.mapError((error) =>
            error._tag === "StorageFaultError"
              ? error
              : mapSqlError("rollbackGeneration")(error),
          ),
        ),

    purgeGeneration: (generation) =>
      writeSql
        .withTransaction(
          Effect.gen(function* () {
            const meta = yield* readMetaInternal()
            if (meta.activeGeneration === generation) return
            yield* writeSql`
              DELETE FROM rama_pstate_entries
              WHERE topology_name = ${topologyName} AND generation = ${generation}
            `
            yield* writeSql`
              DELETE FROM rama_table_rows
              WHERE topology_name = ${topologyName} AND generation = ${generation}
            `
            if (meta.previousGeneration === generation) {
              yield* writeSql`
                UPDATE rama_meta
                SET previous_generation = NULL
                WHERE topology_name = ${topologyName}
              `
            }
          }),
        )
        .pipe(Effect.mapError(mapSqlError("purgeGeneration"))),

    listPendingOutboxWorkflows: () =>
      queryPendingOutbox(topologyName).pipe(
        Effect.map((rows): readonly OutboxWorkflowRecord[] =>
          rows.map((row) => ({
            ...row,
            sourceOffset: asDepotOffset(Number(row.sourceOffset)),
            attempts: Number(row.attempts),
          })),
        ),
        Effect.mapError(mapSqlError("listPendingOutboxWorkflows")),
      ),

    listAllOutboxWorkflows: () =>
      queryAllOutbox(topologyName).pipe(
        Effect.map((rows): readonly OutboxWorkflowRecord[] =>
          rows.map((row) => ({
            ...row,
            sourceOffset: asDepotOffset(Number(row.sourceOffset)),
            attempts: Number(row.attempts),
          })),
        ),
        Effect.mapError(mapSqlError("listAllOutboxWorkflows")),
      ),

    markOutboxCompleted: (idempotencyKey) =>
      writeSql`
        UPDATE rama_workflow_outbox
        SET status = 'COMPLETED', attempts = attempts + 1, last_error = NULL
        WHERE topology_name = ${topologyName} AND idempotency_key = ${idempotencyKey}
      `.pipe(Effect.asVoid, Effect.mapError(mapSqlError("markOutboxCompleted"))),

    markOutboxFailed: (idempotencyKey, errorMessage, permanent) =>
      writeSql`
        UPDATE rama_workflow_outbox
        SET status = ${permanent ? "FAILED" : "PENDING"},
            attempts = attempts + 1,
            last_error = ${errorMessage}
        WHERE topology_name = ${topologyName} AND idempotency_key = ${idempotencyKey}
      `.pipe(Effect.asVoid, Effect.mapError(mapSqlError("markOutboxFailed"))),
  }
}

export const makeTursoStorageLayer = (
  options: TursoStorageOptions = {},
): Layer.Layer<RamaStorage, never, SqlClient.SqlClient> =>
  Layer.effect(
    RamaStorage,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return makeTursoStorage(sql, options)
    }),
  )
