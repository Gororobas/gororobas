import { Clock, Context, Effect, Layer, Schema, Semaphore, Stream, SubscriptionRef } from "effect"
import { SqlClient, SqlSchema } from "effect/sql"
import type { SqlError, Statement } from "effect/sql"
import type { Workflow, WorkflowEngine } from "effect/workflow"

// ─── Typed Errors ─────────────────────────────────────────────────────────────

export class DagValidationError extends Schema.TaggedError<DagValidationError>()("DagValidationError", { errors: Schema.Array(Schema.String) }) {}
export class CommandIdConflictError extends Schema.TaggedError<CommandIdConflictError>()("CommandIdConflictError", { depot: Schema.String, commandId: Schema.String, existingOffset: Schema.Int }) {}
export class CodecError extends Schema.TaggedError<CodecError>()("CodecError", { target: Schema.String, message: Schema.String }) {}
export class KernelStorageError extends Schema.TaggedError<KernelStorageError>()("KernelStorageError", { operation: Schema.String, message: Schema.String }) {}
export class CommandRejectedError extends Schema.TaggedError<CommandRejectedError>()("CommandRejectedError", { commandName: Schema.String, reason: Schema.String }) {}
export class WorkflowDispatchError extends Schema.TaggedError<WorkflowDispatchError>()("WorkflowDispatchError", { workflowTag: Schema.String, idempotencyKey: Schema.String, message: Schema.String }) {}
export class RollbackUnavailableError extends Schema.TaggedError<RollbackUnavailableError>()("RollbackUnavailableError", { projection: Schema.String }) {}

export type KernelError =
  | DagValidationError
  | CommandIdConflictError
  | CodecError
  | KernelStorageError
  | CommandRejectedError
  | WorkflowDispatchError
  | RollbackUnavailableError

// ─── Canonical JSON & Helpers ─────────────────────────────────────────────────

const UnknownJson = Schema.fromJsonString(Schema.Unknown)
const encodeJson = Schema.encodeEffect(UnknownJson)
const decodeJson = Schema.decodeUnknownEffect(UnknownJson)

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[k]
      if (v !== undefined) out[k] = sortKeys(v)
    }
    return out
  }
  return value
}

const msg = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
const mapCodec = (target: string) => (cause: unknown) => new CodecError({ target, message: msg(cause) })
const mapStorage = (operation: string) => (cause: unknown) => new KernelStorageError({ operation, message: msg(cause) })
const checkId = (name: string) => {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Invalid SQL identifier: ${name}`)
  return name
}
const currentTraceparent: Effect.Effect<string | null> = Effect.currentSpan.pipe(
  Effect.map((s) => `00-${s.traceId}-${s.spanId}-01`),
  Effect.catch(() => Effect.succeed<string | null>(null)),
)

// ─── Versioned Event Depot, SQL Projection, Workflow Bridge, Stage DAG ────────

export interface DecodedEvent<A> {
  readonly offset: number; readonly depot: string; readonly schemaVersion: number
  readonly commandId: string; readonly traceContext: string | null; readonly appendedAtMs: number; readonly payload: A
}

export interface DepotRef {
  readonly _tag: "Depot"; readonly name: string; readonly version: number
  readonly decodeVersioned: (payloadJson: string, storedVersion: number) => Effect.Effect<unknown, CodecError>
}

export interface Depot<Name extends string, A, E = unknown> extends DepotRef {
  readonly name: Name; readonly schema: Schema.Codec<A, E, never, never>
  readonly encodeCanonical: (value: A) => Effect.Effect<string, CodecError>
  readonly decodeVersioned: (payloadJson: string, storedVersion: number) => Effect.Effect<A, CodecError>
}

export function defineDepot<Name extends string, A, E>(options: {
  readonly name: Name; readonly schema: Schema.Codec<A, E, never, never>
  readonly version?: number; readonly upcasters?: Readonly<Record<number, (raw: unknown) => unknown>>
}): Depot<Name, A, E> {
  const version = options.version ?? 1
  const upcasters = options.upcasters ?? {}
  const encode = Schema.encodeEffect(options.schema)
  const decode = Schema.decodeUnknownEffect(options.schema)
  return {
    _tag: "Depot", name: options.name, version, schema: options.schema,
    encodeCanonical: (value) => encode(value).pipe(Effect.flatMap((e) => encodeJson(sortKeys(e))), Effect.mapError(mapCodec(`depot:${options.name}:encode`))),
    decodeVersioned: (payloadJson, storedVersion) =>
      Effect.gen(function* () {
        if (storedVersion > version) return yield* new CodecError({ target: `depot:${options.name}`, message: `Stored v${storedVersion} > v${version}` })
        let raw = yield* decodeJson(payloadJson).pipe(Effect.mapError(mapCodec(`depot:${options.name}:json`)))
        for (let v = storedVersion; v < version; v++) {
          const up = upcasters[v]
          if (up === undefined) return yield* new CodecError({ target: `depot:${options.name}`, message: `Missing upcaster v${v}->v${v + 1}` })
          raw = up(raw)
        }
        return yield* decode(raw).pipe(Effect.mapError(mapCodec(`depot:${options.name}`)))
      }),
  }
}

export interface SqlProjection<Name extends string = string> {
  readonly _tag: "SqlProjection"; readonly name: Name
  readonly physicalTable: (generation: number) => string
  readonly createTableSql: (physicalTable: string) => string
  readonly createIndexSqls: (physicalTable: string, indexName: (suffix: string) => string) => ReadonlyArray<string>
}

export function defineSqlProjection<Name extends string>(options: {
  readonly name: Name; readonly createTableSql: (physicalTable: string) => string
  readonly createIndexSqls?: (physicalTable: string, indexName: (suffix: string) => string) => ReadonlyArray<string>
}): SqlProjection<Name> {
  const safeName = checkId(options.name) as Name
  return { _tag: "SqlProjection", name: safeName, physicalTable: (g) => `${safeName}__g${g}`, createTableSql: options.createTableSql, createIndexSqls: options.createIndexSqls ?? (() => []) }
}

export interface RegisteredWorkflow {
  readonly tag: string
  readonly executeJson: (payloadJson: string, idempotencyKey: string) => Effect.Effect<void, CodecError | WorkflowDispatchError, WorkflowEngine.WorkflowEngine>
}

export function registerWorkflow<
  Tag extends string,
  Payload extends Workflow.AnyStructSchema & { readonly EncodingServices: never },
  Success extends Schema.Top & { readonly DecodingServices: never },
  Error extends Schema.Top & { readonly DecodingServices: never },
>(workflow: Workflow.Workflow<Tag, Payload, Success, Error>): RegisteredWorkflow {
  const decodePayload = Schema.decodeUnknownEffect(workflow.payloadSchema as unknown as Schema.Codec<Payload["Type"], unknown, never, never>)
  return {
    tag: workflow._tag,
    executeJson: (payloadJson, idempotencyKey) =>
      decodeJson(payloadJson).pipe(
        Effect.flatMap(decodePayload),
        Effect.mapError(mapCodec(`workflow:${workflow._tag}`)),
        Effect.flatMap((payload) =>
          workflow.execute(payload).pipe(
            Effect.asVoid,
            Effect.mapError((cause) => new WorkflowDispatchError({ workflowTag: workflow._tag, idempotencyKey, message: msg(cause) })),
          ),
        ),
      ),
  }
}

export type StageKind = "fold" | "view"
export interface StageRunContext {
  readonly sql: SqlClient.SqlClient; readonly isRebuild: boolean
  readonly table: (projection: SqlProjection) => string; readonly tableRef: (projection: SqlProjection) => Statement.Fragment
  readonly eventsOf: <Name extends string, A, E>(depot: Depot<Name, A, E>) => ReadonlyArray<DecodedEvent<A>>
  readonly allEvents: ReadonlyArray<DecodedEvent<unknown>>
  readonly enqueueWorkflow: <Tag extends string, Payload extends Workflow.AnyStructSchema, Success extends Schema.Top, Error extends Schema.Top>(
    workflow: Workflow.Workflow<Tag, Payload, Success, Error>, payload: Payload["Type"], sourceOffset: number, traceContext?: string | null,
  ) => Effect.Effect<void, CodecError>
}

export interface Stage {
  readonly id: string; readonly kind: StageKind; readonly inputDepots: ReadonlyArray<DepotRef>
  readonly outputTables: ReadonlyArray<SqlProjection>; readonly upstreamStages: ReadonlyArray<string>
  readonly run: (ctx: StageRunContext) => Effect.Effect<void, KernelError | SqlError.SqlError>
}

export const defineStage = (options: Omit<Stage, "upstreamStages"> & { readonly upstreamStages?: ReadonlyArray<string> }): Stage =>
  ({ ...options, upstreamStages: options.upstreamStages ?? [] })

/** Validates single-writer table ownership, pure-view discipline, and acyclicity via Kahn's sort. */
export const validateStageDag = (stages: ReadonlyArray<Stage>): Effect.Effect<ReadonlyArray<Stage>, DagValidationError> => {
  const errors: Array<string> = []
  const byId = new Map<string, Stage>()
  const owners = new Map<string, string>()
  for (const s of stages) {
    if (byId.has(s.id)) errors.push(`Duplicate stage id: ${s.id}`)
    byId.set(s.id, s)
    if (s.kind === "view" && s.inputDepots.length > 0) errors.push(`View stage '${s.id}' must not declare inputDepots`)
    for (const t of s.outputTables) {
      const prev = owners.get(t.name)
      if (prev !== undefined) errors.push(`Table '${t.name}' has multiple writers: '${prev}' and '${s.id}'`)
      else owners.set(t.name, s.id)
    }
  }
  const inDeg = new Map(stages.map((s) => [s.id, 0]))
  const down = new Map(stages.map((s) => [s.id, [] as Array<string>]))
  for (const s of stages) {
    for (const up of s.upstreamStages) {
      if (!byId.has(up)) errors.push(`Stage '${s.id}' references unknown upstream '${up}'`)
      else { down.get(up)!.push(s.id); inDeg.set(s.id, inDeg.get(s.id)! + 1) }
    }
  }
  const queue = stages.filter((s) => inDeg.get(s.id) === 0).map((s) => s.id)
  const ordered: Array<Stage> = []
  while (queue.length > 0) {
    const id = queue.shift()!
    ordered.push(byId.get(id)!)
    for (const next of down.get(id)!) {
      const rem = inDeg.get(next)! - 1
      inDeg.set(next, rem)
      if (rem === 0) queue.push(next)
    }
  }
  if (ordered.length !== stages.length) {
    errors.push(`Stage DAG contains a cycle involving: ${stages.filter((s) => inDeg.get(s.id)! > 0).map((s) => s.id).join(", ")}`)
  }
  return errors.length > 0 ? Effect.fail(new DagValidationError({ errors })) : Effect.succeed(ordered)
}

// ─── Kernel Config, Schemas & Implementation ──────────────────────────────────

export type AckLevel = "none" | "append" | "commit"
export interface AppendResult { readonly offset: number; readonly deduplicated: boolean }
export interface GenerationState { readonly activeGen: number; readonly previousGen: number | null }
export interface GuardedReadContext {
  readonly sql: SqlClient.SqlClient; readonly committedOffset: number
  readonly table: (projection: SqlProjection) => string; readonly tableRef: (projection: SqlProjection) => Statement.Fragment
}
export interface KernelConfig {
  readonly topologyName?: string; readonly depots: ReadonlyArray<DepotRef>; readonly projections: ReadonlyArray<SqlProjection>
  readonly stages: ReadonlyArray<Stage>; readonly workflows?: ReadonlyArray<RegisteredWorkflow>; readonly maxOutboxAttempts?: number
}

const RawEventRow = Schema.Struct({
  offset: Schema.Number, depot: Schema.String, schemaVersion: Schema.Number,
  commandId: Schema.String, payloadJson: Schema.String, traceContext: Schema.NullOr(Schema.String), appendedAtMs: Schema.Number,
})
const OutboxRowSchema = Schema.Struct({
  idempotencyKey: Schema.String, workflowTag: Schema.String, sourceOffset: Schema.Number, payloadJson: Schema.String,
  traceContext: Schema.NullOr(Schema.String), status: Schema.Literals(["PENDING", "COMPLETED", "FAILED"]), attempts: Schema.Number, lastError: Schema.NullOr(Schema.String),
})
export type OutboxRow = typeof OutboxRowSchema.Type
interface StagedIntent { readonly idempotencyKey: string; readonly workflowTag: string; readonly sourceOffset: number; readonly payloadJson: string; readonly traceContext: string | null }

export const makeProjectionKernel = (config: KernelConfig) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const topology = config.topologyName ?? "default"
    const maxAttempts = config.maxOutboxAttempts ?? 3
    const orderedStages = yield* validateStageDag(config.stages)
    const depotByName = new Map(config.depots.map((d) => [d.name, d]))
    const projByName = new Map(config.projections.map((p) => [p.name, p]))
    const wfByTag = new Map((config.workflows ?? []).map((w) => [w.tag, w]))
    const writeGate = yield* Semaphore.make(1)

    const execRaw = (stmt: string) => sql`${sql.literal(stmt)}`.pipe(Effect.asVoid, Effect.mapError(mapStorage("execRaw")))
    const runTx = <A, E extends KernelError | SqlError.SqlError>(op: string, effect: Effect.Effect<A, E>) =>
      sql.withTransaction(effect).pipe(Effect.mapError((e): Exclude<E, SqlError.SqlError> | KernelStorageError => (e._tag === "SqlError" ? mapStorage(op)(e) : (e as Exclude<E, SqlError.SqlError>))))
    const materializeGen = (proj: SqlProjection, gen: number) =>
      execRaw(proj.createTableSql(proj.physicalTable(gen))).pipe(
        Effect.andThen(Effect.forEach(proj.createIndexSqls(proj.physicalTable(gen), (s) => `idx_${proj.physicalTable(gen)}_${checkId(s)}`), execRaw, { discard: true })),
      )
    const pointView = (proj: SqlProjection, gen: number) =>
      execRaw(`DROP VIEW IF EXISTS ${proj.name}`).pipe(Effect.andThen(execRaw(`CREATE VIEW ${proj.name} AS SELECT * FROM ${proj.physicalTable(gen)}`)))
    const flipGenerations = (updates: ReadonlyArray<readonly [SqlProjection, number]>) =>
      Effect.forEach(updates, ([p, g]) => sql`UPDATE kernel_projection_gens SET previous_gen = active_gen, active_gen = ${g} WHERE projection_name = ${p.name}`.pipe(Effect.andThen(pointView(p, g))), { discard: true })

    yield* Effect.gen(function* () {
      yield* sql`CREATE TABLE IF NOT EXISTS kernel_events (offset INTEGER PRIMARY KEY AUTOINCREMENT, depot TEXT NOT NULL, schema_version INTEGER NOT NULL, command_id TEXT NOT NULL UNIQUE, payload_json TEXT NOT NULL, trace_context TEXT, appended_at_ms INTEGER NOT NULL)`
      yield* sql`CREATE TABLE IF NOT EXISTS kernel_meta (topology_name TEXT PRIMARY KEY, committed_offset INTEGER NOT NULL)`
      yield* sql`CREATE TABLE IF NOT EXISTS kernel_projection_gens (projection_name TEXT PRIMARY KEY, active_gen INTEGER NOT NULL, previous_gen INTEGER)`
      yield* sql`CREATE TABLE IF NOT EXISTS kernel_outbox (idempotency_key TEXT PRIMARY KEY, workflow_tag TEXT NOT NULL, source_offset INTEGER NOT NULL, payload_json TEXT NOT NULL, trace_context TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL, last_error TEXT)`
      yield* sql`INSERT OR IGNORE INTO kernel_meta (topology_name, committed_offset) VALUES (${topology}, 0)`
      for (const p of config.projections) yield* sql`INSERT OR IGNORE INTO kernel_projection_gens (projection_name, active_gen, previous_gen) VALUES (${p.name}, 1, NULL)`
    }).pipe(Effect.mapError(mapStorage("initialize")))

    const readGens = () =>
      sql<{ projectionName: string; activeGen: number; previousGen: number | null }>`SELECT projection_name, active_gen, previous_gen FROM kernel_projection_gens`.pipe(
        Effect.map((rows) => new Map(rows.map((r) => [r.projectionName, { activeGen: Number(r.activeGen), previousGen: r.previousGen === null ? null : Number(r.previousGen) }]))),
        Effect.mapError(mapStorage("readGenerations")),
      )
    const initialGens = yield* readGens()
    for (const proj of config.projections) {
      const gen = initialGens.get(proj.name)?.activeGen ?? 1
      yield* materializeGen(proj, gen)
      yield* pointView(proj, gen)
    }

    const readCommitted = () =>
      sql<{ committedOffset: number }>`SELECT committed_offset FROM kernel_meta WHERE topology_name = ${topology}`.pipe(
        Effect.map((r) => Number(r[0]?.committedOffset ?? 0)),
        Effect.mapError(mapStorage("readCommittedOffset")),
      )
    const readEvents = SqlSchema.findAll({
      Request: Schema.Struct({ afterOffset: Schema.Number, maxOffset: Schema.Number, limit: Schema.Number }),
      Result: RawEventRow,
      execute: ({ afterOffset, maxOffset, limit }) =>
        sql`SELECT offset, depot, schema_version, command_id, payload_json, trace_context, appended_at_ms FROM kernel_events WHERE offset > ${afterOffset} AND offset <= ${maxOffset} ORDER BY offset ASC LIMIT ${limit}`,
    })
    const queryOutbox = SqlSchema.findAll({
      Request: Schema.Boolean,
      Result: OutboxRowSchema,
      execute: (onlyPending) =>
        onlyPending
          ? sql`SELECT idempotency_key, workflow_tag, source_offset, payload_json, trace_context, status, attempts, last_error FROM kernel_outbox WHERE status = 'PENDING' ORDER BY source_offset ASC`
          : sql`SELECT idempotency_key, workflow_tag, source_offset, payload_json, trace_context, status, attempts, last_error FROM kernel_outbox ORDER BY source_offset ASC`,
    })

    const committedOffsetRef = yield* SubscriptionRef.make(yield* readCommitted())

    const decodeBatch = (rows: ReadonlyArray<typeof RawEventRow.Type>) =>
      Effect.forEach(rows, (row) =>
        Effect.gen(function* () {
          const depot = depotByName.get(row.depot)
          if (depot === undefined) return yield* new CodecError({ target: `depot:${row.depot}`, message: `Unknown depot at offset ${row.offset}` })
          return {
            offset: Number(row.offset), depot: row.depot, schemaVersion: Number(row.schemaVersion), commandId: row.commandId,
            traceContext: row.traceContext, appendedAtMs: Number(row.appendedAtMs),
            payload: yield* depot.decodeVersioned(row.payloadJson, Number(row.schemaVersion)),
          } satisfies DecodedEvent<unknown>
        }),
      )

    const makeStageCtx = (events: ReadonlyArray<DecodedEvent<unknown>>, genMap: ReadonlyMap<string, number>, isRebuild: boolean, outbox: Array<StagedIntent>): StageRunContext => {
      const table = (p: SqlProjection) => p.physicalTable(genMap.get(p.name) ?? 1)
      return {
        sql, isRebuild, table, tableRef: (p) => sql.literal(table(p)), allEvents: events,
        eventsOf: <Name extends string, A, E>(d: Depot<Name, A, E>) => events.filter((e): e is DecodedEvent<A> => e.depot === d.name),
        enqueueWorkflow: (wf, payload, sourceOffset, traceContext) =>
          isRebuild ? Effect.void : Schema.encodeEffect(wf.payloadSchema as unknown as Schema.Codec<typeof payload, unknown, never, never>)(payload).pipe(
            Effect.flatMap((enc) => encodeJson(sortKeys(enc))),
            Effect.mapError(mapCodec(`workflow:${wf._tag}:enqueue`)),
            Effect.tap((payloadJson) => Effect.sync(() => { outbox.push({ idempotencyKey: wf.idempotencyKey(payload), workflowTag: wf._tag, sourceOffset, payloadJson, traceContext: traceContext ?? null }) })),
            Effect.asVoid,
          ),
      }
    }

    const appendUnlocked = <Name extends string, A, E>(depot: Depot<Name, A, E>, payload: NoInfer<A>, options: { readonly commandId: string; readonly traceContext?: string | null }) =>
      Effect.gen(function* () {
        const payloadJson = yield* depot.encodeCanonical(payload)
        const traceContext = options.traceContext ?? (yield* currentTraceparent)
        const appendedAtMs = yield* Clock.currentTimeMillis
        return yield* runTx("append", Effect.gen(function* () {
          const found = (yield* sql<{ offset: number; depot: string; payloadJson: string }>`SELECT offset, depot, payload_json FROM kernel_events WHERE command_id = ${options.commandId}`)[0]
          if (found !== undefined) {
            if (found.depot === depot.name && found.payloadJson === payloadJson) return { offset: Number(found.offset), deduplicated: true } satisfies AppendResult
            return yield* new CommandIdConflictError({ depot: depot.name, commandId: options.commandId, existingOffset: Number(found.offset) })
          }
          const inserted = yield* sql<{ offset: number }>`INSERT INTO kernel_events (depot, schema_version, command_id, payload_json, trace_context, appended_at_ms) VALUES (${depot.name}, ${depot.version}, ${options.commandId}, ${payloadJson}, ${traceContext}, ${appendedAtMs}) RETURNING offset`
          return { offset: Number(inserted[0]!.offset), deduplicated: false } satisfies AppendResult
        }))
      })

    const processBatchUnlocked = (maxBatchSize: number): Effect.Effect<number, KernelError> =>
      Effect.gen(function* () {
        const raw = yield* readEvents({ afterOffset: yield* readCommitted(), maxOffset: Number.MAX_SAFE_INTEGER, limit: maxBatchSize }).pipe(Effect.mapError(mapStorage("readEvents")))
        if (raw.length === 0) return 0
        const decoded = yield* decodeBatch(raw)
        const genMap = new Map(Array.from(yield* readGens(), ([k, v]) => [k, v.activeGen]))
        const stagedOutbox: Array<StagedIntent> = []
        const ctx = makeStageCtx(decoded, genMap, false, stagedOutbox)
        const nextOffset = decoded[decoded.length - 1]!.offset
        yield* runTx("processBatch", Effect.gen(function* () {
          for (const stage of orderedStages) yield* stage.run(ctx)
          for (const i of stagedOutbox) yield* sql`INSERT OR IGNORE INTO kernel_outbox (idempotency_key, workflow_tag, source_offset, payload_json, trace_context, status, attempts, last_error) VALUES (${i.idempotencyKey}, ${i.workflowTag}, ${i.sourceOffset}, ${i.payloadJson}, ${i.traceContext}, 'PENDING', 0, NULL)`
          yield* sql`UPDATE kernel_meta SET committed_offset = ${nextOffset} WHERE topology_name = ${topology}`
        }))
        yield* SubscriptionRef.set(committedOffsetRef, nextOffset)
        return decoded.length
      })

    const catchUpUnlocked = (maxBatchSize: number): Effect.Effect<number, KernelError> =>
      Effect.gen(function* () {
        let total = 0
        while (true) {
          const n = yield* processBatchUnlocked(maxBatchSize)
          total += n
          if (n < maxBatchSize) return total
        }
      })

    const awaitCommitted = (targetOffset: number): Effect.Effect<void> =>
      Effect.gen(function* () {
        if ((yield* SubscriptionRef.get(committedOffsetRef)) >= targetOffset) return
        yield* SubscriptionRef.changes(committedOffsetRef).pipe(Stream.filter((o) => o >= targetOffset), Stream.runHead, Effect.asVoid)
      })

    return {
      committedOffset: committedOffsetRef,
      append: Effect.fn("ProjectionKernel.append")(function* <Name extends string, A, E>(depot: Depot<Name, A, E>, payload: NoInfer<A>, options: { readonly commandId: string; readonly ack?: AckLevel; readonly traceContext?: string }) {
        const res = yield* writeGate.withPermit(appendUnlocked(depot, payload, options))
        if (options.ack === "commit") {
          yield* writeGate.withPermit(catchUpUnlocked(64)).pipe(
            Effect.mapError((e) => (e._tag === "CommandIdConflictError" || e._tag === "CodecError" || e._tag === "KernelStorageError" ? e : mapStorage("appendCommit")(e))),
          )
          yield* awaitCommitted(res.offset)
        }
        return res
      }),
      processBatch: Effect.fn("ProjectionKernel.processBatch")(function* (maxBatchSize = 64) { return yield* writeGate.withPermit(processBatchUnlocked(maxBatchSize)) }),
      catchUp: Effect.fn("ProjectionKernel.catchUp")(function* (maxBatchSize = 64) { return yield* writeGate.withPermit(catchUpUnlocked(maxBatchSize)) }),
      awaitCommitted,
      runGuardedCommand: Effect.fn("ProjectionKernel.runGuardedCommand")(function* <Name extends string, A, E>(options: {
        readonly name: string; readonly depot: Depot<Name, A, E>; readonly commandId: string; readonly ack?: AckLevel
        readonly check: (ctx: GuardedReadContext) => Effect.Effect<NoInfer<A>, CommandRejectedError | KernelStorageError | SqlError.SqlError>
      }) {
        return yield* writeGate.withPermit(Effect.gen(function* () {
          yield* catchUpUnlocked(64)
          const committedOffset = yield* readCommitted()
          const gens = yield* readGens()
          const table = (p: SqlProjection) => p.physicalTable(gens.get(p.name)?.activeGen ?? 1)
          const payload = yield* options.check({ sql, committedOffset, table, tableRef: (p) => sql.literal(table(p)) }).pipe(Effect.mapError((e) => (e._tag === "SqlError" ? mapStorage(`guarded:${options.name}`)(e) : e)))
          const appended = yield* appendUnlocked(options.depot, payload, { commandId: options.commandId })
          if (options.ack === "commit") yield* catchUpUnlocked(64)
          return appended
        }))
      }),
      rebuild: Effect.fn("ProjectionKernel.rebuild")(function* (options?: { readonly batchSize?: number; readonly targetOffset?: number }) {
        const batchSize = options?.batchSize ?? 64
        const initialTarget = options?.targetOffset ?? (yield* readCommitted())
        const nextGenMap = new Map<string, number>()
        let maxNextGen = 2
        for (const [name, g] of yield* readGens()) {
          const next = g.activeGen + 1
          nextGenMap.set(name, next)
          maxNextGen = Math.max(maxNextGen, next)
          const proj = projByName.get(name)
          if (proj !== undefined) yield* materializeGen(proj, next)
        }
        const replayRange = (from: number, to: number) =>
          Effect.gen(function* () {
            let cursor = from
            let count = 0
            while (cursor < to) {
              const raw = yield* readEvents({ afterOffset: cursor, maxOffset: to, limit: batchSize }).pipe(Effect.mapError(mapStorage("rebuild:read")))
              if (raw.length === 0) break
              const decoded = yield* decodeBatch(raw)
              const ctx = makeStageCtx(decoded, nextGenMap, true, [])
              yield* runTx("rebuild:batch", Effect.forEach(orderedStages, (s) => s.run(ctx), { discard: true }))
              cursor = decoded[decoded.length - 1]!.offset
              count += decoded.length
            }
            return { cursor, count }
          })
        const first = yield* replayRange(0, initialTarget)
        return yield* writeGate.withPermit(Effect.gen(function* () {
          const finalTarget = options?.targetOffset ?? (yield* readCommitted())
          const tail = finalTarget > first.cursor ? yield* replayRange(first.cursor, finalTarget) : { cursor: first.cursor, count: 0 }
          yield* runTx("rebuild:flip", flipGenerations(config.projections.map((p) => [p, nextGenMap.get(p.name)!] as const)))
          return { generation: maxNextGen, replayedEvents: first.count + tail.count }
        }))
      }),
      rebuildViews: Effect.fn("ProjectionKernel.rebuildViews")(function* (stageIds?: ReadonlyArray<string>) {
        const targetIds = new Set(stageIds ?? orderedStages.filter((s) => s.kind === "view").map((s) => s.id))
        const errors = Array.from(targetIds).flatMap((id) => {
          const s = orderedStages.find((x) => x.id === id)
          return s === undefined ? [`Unknown stage '${id}'`] : s.kind !== "view" ? [`Stage '${id}' is not a view stage`] : []
        })
        if (errors.length > 0) return yield* new DagValidationError({ errors })
        const selected: Array<Stage> = []
        for (const s of orderedStages) {
          if (targetIds.has(s.id) || s.upstreamStages.some((u) => targetIds.has(u))) {
            if (s.kind !== "view") return yield* new DagValidationError({ errors: [`Downstream '${s.id}' is not a view`] })
            targetIds.add(s.id)
            selected.push(s)
          }
        }
        return yield* writeGate.withPermit(Effect.gen(function* () {
          const genMap = new Map(Array.from(yield* readGens(), ([k, v]) => [k, v.activeGen]))
          const updates: Array<readonly [SqlProjection, number]> = []
          for (const stage of selected) {
            for (const t of stage.outputTables) {
              const nextGen = (genMap.get(t.name) ?? 1) + 1
              genMap.set(t.name, nextGen)
              updates.push([t, nextGen])
              yield* materializeGen(t, nextGen)
            }
          }
          const ctx = makeStageCtx([], genMap, true, [])
          yield* runTx("rebuildViews", Effect.forEach(selected, (s) => s.run(ctx), { discard: true }).pipe(Effect.andThen(flipGenerations(updates))))
          return { rebuiltStages: selected.map((s) => s.id), rebuiltTables: updates.map(([t]) => t.name), depotRecordsRead: 0 as const }
        }))
      }),
      rollback: Effect.fn("ProjectionKernel.rollback")(function* (projectionNames?: ReadonlyArray<string>) {
        return yield* writeGate.withPermit(Effect.gen(function* () {
          const gens = yield* readGens()
          const updates: Array<readonly [SqlProjection, number]> = []
          for (const name of projectionNames ?? Array.from(gens.keys())) {
            const s = gens.get(name)
            if (s === undefined || s.previousGen === null) return yield* new RollbackUnavailableError({ projection: name })
            updates.push([projByName.get(name)!, s.previousGen])
          }
          yield* runTx("rollback", flipGenerations(updates))
          return Object.fromEntries(yield* readGens())
        }))
      }),
      gcOldGenerations: Effect.fn("ProjectionKernel.gcOldGenerations")(function* () {
        return yield* writeGate.withPermit(Effect.gen(function* () {
          const dropped: Array<string> = []
          for (const [name, state] of yield* readGens()) {
            if (state.previousGen === null) continue
            const proj = projByName.get(name)
            if (proj === undefined) continue
            const oldPhys = proj.physicalTable(state.previousGen)
            yield* execRaw(`DROP TABLE IF EXISTS ${oldPhys}`)
            yield* sql`UPDATE kernel_projection_gens SET previous_gen = NULL WHERE projection_name = ${name}`.pipe(Effect.mapError(mapStorage("gc")))
            dropped.push(oldPhys)
          }
          return dropped
        }))
      }),
      drainOutbox: Effect.fn("ProjectionKernel.drainOutbox")(function* () {
        const pending = yield* queryOutbox(true).pipe(Effect.mapError(mapStorage("drainOutbox:list")))
        let dispatched = 0
        for (const row of pending) {
          const wf = wfByTag.get(row.workflowTag)
          if (wf === undefined) return yield* new WorkflowDispatchError({ workflowTag: row.workflowTag, idempotencyKey: row.idempotencyKey, message: `Unregistered workflow '${row.workflowTag}'` })
          const outcome = yield* Effect.result(wf.executeJson(row.payloadJson, row.idempotencyKey))
          if (outcome._tag === "Success") {
            yield* sql`UPDATE kernel_outbox SET status = 'COMPLETED', attempts = attempts + 1, last_error = NULL WHERE idempotency_key = ${row.idempotencyKey}`.pipe(Effect.mapError(mapStorage("drainOutbox:complete")))
            dispatched += 1
          } else {
            const attempts = Number(row.attempts) + 1
            yield* sql`UPDATE kernel_outbox SET status = ${attempts >= maxAttempts ? "FAILED" : "PENDING"}, attempts = ${attempts}, last_error = ${outcome.failure.message} WHERE idempotency_key = ${row.idempotencyKey}`.pipe(Effect.mapError(mapStorage("drainOutbox:fail")))
            return yield* outcome.failure
          }
        }
        return dispatched
      }),
      activeTable: (p: SqlProjection) => readGens().pipe(Effect.map((g) => p.physicalTable(g.get(p.name)?.activeGen ?? 1))),
      generations: () => readGens().pipe(Effect.map((g) => Object.fromEntries(g))),
      listOutbox: () => queryOutbox(false).pipe(Effect.mapError(mapStorage("listOutbox"))),
    }
  })

export type ProjectionKernelService = Effect.Success<ReturnType<typeof makeProjectionKernel>>

export class ProjectionKernel extends Context.Service<ProjectionKernel, ProjectionKernelService>()(
  "@gororobas/minimal-projection-kernel/ProjectionKernel",
) {}

export const layer = (
  config: KernelConfig,
): Layer.Layer<ProjectionKernel, DagValidationError | KernelStorageError, SqlClient.SqlClient> =>
  Layer.effect(ProjectionKernel, makeProjectionKernel(config))
