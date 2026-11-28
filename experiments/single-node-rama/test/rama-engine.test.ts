import { Effect, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import {
  CommandIdConflictError,
  CommandRejectedError,
  Path,
  createRamaRuntime,
  defineDepot,
  defineGuardedCommand,
  definePState,
  defineRamaModule,
  defineReactiveTrigger,
  defineTransformation,
  makeMemoryStorage,
  makeTursoSqlLayer,
  makeTursoStorage,
} from "../src/rama/index.js"

const CounterEvent = Schema.Struct({
  key: Schema.NonEmptyString,
  delta: Schema.Int,
})

const CounterDepot = defineDepot("CounterEvent", CounterEvent)
const CounterPState = definePState("Counters", {
  keySchema: Schema.NonEmptyString,
  valueSchema: Schema.Struct({
    total: Schema.Int,
    updates: Schema.Int,
  }),
})
const AuditDepot = defineDepot(
  "AuditEvent",
  Schema.Struct({ key: Schema.NonEmptyString, total: Schema.Int }),
)
const AuditPState = definePState("Audits", {
  keySchema: Schema.NonEmptyString,
  valueSchema: Schema.Array(Schema.Int),
})

describe("Single-Node Rama Engine", () => {
  it("validates DAG acyclicity, single-writer ownership, and allows trigger feedback loops", async () => {
    const P1 = definePState("P1", { keySchema: Schema.String, valueSchema: Schema.Int })
    const P2 = definePState("P2", { keySchema: Schema.String, valueSchema: Schema.Int })

    // Cycle: T1 writes P1, reads P2; T2 writes P2, reads P1 -> MUST reject!
    const cyclic = await Effect.runPromise(
      defineRamaModule({
        name: "cyclic",
        depots: [CounterDepot],
        pstates: [P1, P2],
        transformations: [
          defineTransformation({
            id: "T1",
            inputDepots: [CounterDepot],
            inputPStates: [P2],
            outputPStates: [P1],
            run: () => Effect.void,
          }),
          defineTransformation({
            id: "T2",
            inputDepots: [],
            inputPStates: [P1],
            outputPStates: [P2],
            run: () => Effect.void,
          }),
        ],
      }).pipe(Effect.result),
    )
    expect(cyclic._tag).toBe("Failure")
    if (cyclic._tag === "Failure") {
      expect(cyclic.failure.errors.some((e) => e.includes("cycle"))).toBe(true)
    }

    // Multiple writers to same PState -> MUST reject!
    const multiWriter = await Effect.runPromise(
      defineRamaModule({
        name: "multi-writer",
        depots: [CounterDepot],
        pstates: [P1],
        transformations: [
          defineTransformation({
            id: "T1",
            inputDepots: [CounterDepot],
            inputPStates: [],
            outputPStates: [P1],
            run: () => Effect.void,
          }),
          defineTransformation({
            id: "T2",
            inputDepots: [CounterDepot],
            inputPStates: [],
            outputPStates: [P1],
            run: () => Effect.void,
          }),
        ],
      }).pipe(Effect.result),
    )
    expect(multiWriter._tag).toBe("Failure")
    if (multiWriter._tag === "Failure") {
      expect(multiWriter.failure.errors.some((e) => e.includes("multiple writers"))).toBe(true)
    }

    // Trigger feedback loop (Trigger reads CounterPState and emits back to CounterDepot) -> VALID!
    const triggerLoop = defineReactiveTrigger({
      name: "FeedbackTrigger",
      payloadSchema: Schema.Struct({ key: Schema.NonEmptyString }),
      readPStates: [CounterPState],
      emitDepots: [CounterDepot],
      run: () => Effect.void,
    })

    const valid = await Effect.runPromise(
      defineRamaModule({
        name: "trigger-feedback-valid",
        depots: [CounterDepot],
        pstates: [CounterPState],
        transformations: [
          defineTransformation({
            id: "Accumulate",
            inputDepots: [CounterDepot],
            inputPStates: [],
            outputPStates: [CounterPState],
            triggers: [triggerLoop],
            run: () => Effect.void,
          }),
        ],
        triggers: [triggerLoop],
      }),
    )
    expect(valid.graph.topologicalOrder).toEqual(["Accumulate"])
  })

  it("enforces CommandId idempotency, conflict rejection, crash rollback, reactive proxies, outbox triggers, and trigger-free rebuilds", async () => {
    let triggerExecutions = 0
    let shouldCrash = false

    const AuditTrigger = defineReactiveTrigger({
      name: "EmitAudit",
      payloadSchema: Schema.Struct({ key: Schema.NonEmptyString, total: Schema.Int }),
      readPStates: [CounterPState],
      emitDepots: [AuditDepot],
      run: ({ idempotencyKey, payload, emit }) =>
        Effect.gen(function* () {
          triggerExecutions += 1
          yield* emit(AuditDepot, payload, `audit-cmd:${idempotencyKey}`)
        }),
    })

    const mod = await Effect.runPromise(
      defineRamaModule({
        name: "counter-app",
        depots: [CounterDepot, AuditDepot],
        pstates: [CounterPState, AuditPState],
        transformations: [
          defineTransformation({
            id: "UpdateCounters",
            inputDepots: [CounterDepot],
            inputPStates: [],
            outputPStates: [CounterPState],
            triggers: [AuditTrigger],
            run: (ctx) =>
              Effect.gen(function* () {
                for (const rec of ctx.records(CounterDepot)) {
                  const prev = Option.getOrElse(
                    yield* ctx.read(CounterPState, rec.payload.key),
                    () => ({ total: 0, updates: 0 }),
                  )
                  const next = {
                    total: prev.total + rec.payload.delta,
                    updates: prev.updates + 1,
                  }
                  yield* ctx.write(CounterPState, rec.payload.key, next)
                  yield* ctx.emitTrigger(AuditTrigger, {
                    idempotencyKey: `audit:${rec.offset}`,
                    sourceOffset: rec.offset,
                    payload: { key: rec.payload.key, total: next.total },
                  })
                }
              }),
          }),
          defineTransformation({
            id: "RecordAudits",
            inputDepots: [AuditDepot],
            inputPStates: [],
            outputPStates: [AuditPState],
            run: (ctx) =>
              Effect.gen(function* () {
                for (const rec of ctx.records(AuditDepot)) {
                  const prev = Option.getOrElse(
                    yield* ctx.read(AuditPState, rec.payload.key),
                    () => [],
                  )
                  yield* ctx.write(AuditPState, rec.payload.key, [...prev, rec.payload.total])
                }
              }),
          }),
        ],
        triggers: [AuditTrigger],
      }),
    )

    const storage = makeMemoryStorage({
      shouldFailBeforeCommit: () => (shouldCrash ? "injected crash" : undefined),
    })

    const runtime = await Effect.runPromise(createRamaRuntime(mod, storage))

    // Reactive proxy subscription on CounterPState["k1"]
    const observedChanges: { offset: number; total: number | undefined }[] = []
    const proxy = await Effect.runPromise(
      runtime.subscribe(CounterPState, "k1", (change) => {
        observedChanges.push({
          offset: change.offset,
          total: Option.isSome(change.current) ? change.current.value.total : undefined,
        })
      }),
    )

    // 1. Append with ackLevel="ack" -> linearizable read immediately sees total=5
    const r1 = await Effect.runPromise(
      runtime.append(CounterDepot, { key: "k1", delta: 5 }, { commandId: "cmd-1", ackLevel: "ack" }),
    )
    expect(r1).toEqual({ offset: 1, deduplicated: false })
    expect(Option.getOrUndefined(proxy.deref())).toEqual({ total: 5, updates: 1 })
    expect(observedChanges).toEqual([{ offset: 1, total: 5 }])

    // 2. Idempotent retry with identical payload -> same offset, no duplicate apply!
    const r1Retry = await Effect.runPromise(
      runtime.append(CounterDepot, { key: "k1", delta: 5 }, { commandId: "cmd-1", ackLevel: "ack" }),
    )
    expect(r1Retry).toEqual({ offset: 1, deduplicated: true })
    expect(Option.getOrUndefined(await Effect.runPromise(runtime.read(CounterPState, "k1")))).toEqual(
      { total: 5, updates: 1 },
    )

    // 3. Conflicting retry with same commandId & different payload -> CommandIdConflictError!
    const conflictExit = await Effect.runPromise(
      runtime
        .append(
          CounterDepot,
          { key: "k1", delta: 99 },
          { commandId: "cmd-1", ackLevel: "appendAck" },
        )
        .pipe(Effect.result),
    )
    expect(conflictExit._tag).toBe("Failure")
    if (conflictExit._tag === "Failure") {
      expect(conflictExit.failure).toBeInstanceOf(CommandIdConflictError)
    }

    // 4. Append with appendAck, crash microbatch before commit -> zero leaked state/outbox/proxy updates!
    await Effect.runPromise(
      runtime.append(
        CounterDepot,
        { key: "k1", delta: 7 },
        { commandId: "cmd-2", ackLevel: "appendAck" },
      ),
    )
    shouldCrash = true
    const crashed = await Effect.runPromise(runtime.processMicrobatch().pipe(Effect.result))
    expect(crashed._tag).toBe("Failure")
    expect(await Effect.runPromise(storage.getCommittedOffset())).toBe(1)
    expect(Option.getOrUndefined(proxy.deref())).toEqual({ total: 5, updates: 1 })
    expect((await Effect.runPromise(storage.listAllOutboxIntents())).length).toBe(1)

    // 5. Retry after recovery -> commits cleanly and notifies proxy!
    shouldCrash = false
    await Effect.runPromise(runtime.drain())
    expect(await Effect.runPromise(storage.getCommittedOffset())).toBe(2)
    expect(Option.getOrUndefined(proxy.deref())).toEqual({ total: 12, updates: 2 })
    expect(observedChanges).toEqual([
      { offset: 1, total: 5 },
      { offset: 2, total: 12 },
    ])

    // 6. Process outbox triggers -> emits AuditEvent into depot -> drain updates AuditPState
    const sweep = await Effect.runPromise(runtime.processTriggers())
    expect(sweep.completed).toBe(2)
    expect(triggerExecutions).toBe(2)
    await Effect.runPromise(runtime.drain())
    expect(Option.getOrUndefined(await Effect.runPromise(runtime.read(AuditPState, "k1")))).toEqual(
      [5, 12],
    )

    // 7. Versioned rebuild from offset 0 -> matches snapshot AND NEVER re-fires triggers!
    const rebuilt = await Effect.runPromise(runtime.rebuild(1))
    expect(rebuilt.matchesPreviousSnapshot).toBe(true)
    expect(rebuilt.generation).toBe(2)
    expect(triggerExecutions).toBe(2)
    expect((await Effect.runPromise(storage.listPendingOutboxIntents())).length).toBe(0)

    // 8. Path navigator select over PState
    const totals = await Effect.runPromise(
      runtime.select(CounterPState, "k1", Path.field("total")),
    )
    expect(totals).toEqual([12])
    proxy.unsubscribe()
  })

  it("serializes concurrent guarded commands to eliminate TOCTOU races", async () => {
    const QuotaDepot = defineDepot("Spend", Schema.Struct({ user: Schema.NonEmptyString }))
    const QuotaState = definePState("QuotaUsed", {
      keySchema: Schema.NonEmptyString,
      valueSchema: Schema.Int,
    })

    const SpendOnce = defineGuardedCommand<"SpendOnce", { user: string; cmdId: string }, number>({
      name: "SpendOnce",
      readPStates: [QuotaState],
      emitDepots: [QuotaDepot],
      run: ({ input, read, emit }) =>
        Effect.gen(function* () {
          const used = Option.getOrElse(yield* read(QuotaState, input.user), () => 0)
          if (used >= 1) {
            return yield* Effect.fail(
              new CommandRejectedError({ commandName: "SpendOnce", reason: "quota exhausted" }),
            )
          }
          const res = yield* emit(QuotaDepot, { user: input.user }, input.cmdId)
          return res.offset
        }),
    })

    const mod = await Effect.runPromise(
      defineRamaModule({
        name: "quota-test",
        depots: [QuotaDepot],
        pstates: [QuotaState],
        transformations: [
          defineTransformation({
            id: "CountSpends",
            inputDepots: [QuotaDepot],
            inputPStates: [],
            outputPStates: [QuotaState],
            run: (ctx) =>
              Effect.gen(function* () {
                for (const rec of ctx.records(QuotaDepot)) {
                  const used = Option.getOrElse(yield* ctx.read(QuotaState, rec.payload.user), () => 0)
                  yield* ctx.write(QuotaState, rec.payload.user, used + 1)
                }
              }),
          }),
        ],
        guardedCommands: [SpendOnce],
      }),
    )

    const runtime = await Effect.runPromise(createRamaRuntime(mod, makeMemoryStorage()))

    // Fire 10 concurrent guarded commands against a quota of 1!
    const results = await Effect.runPromise(
      Effect.all(
        Array.from({ length: 10 }, (_, idx) =>
          runtime.runGuardedCommand(SpendOnce, { user: "alice", cmdId: `spend-${idx}` }).pipe(
            Effect.map(() => "OK" as const),
            Effect.catchTag("CommandRejectedError", () => Effect.succeed("REJECTED" as const)),
          ),
        ),
        { concurrency: "unbounded" },
      ),
    )

    expect(results.filter((r) => r === "OK").length).toBe(1)
    expect(results.filter((r) => r === "REJECTED").length).toBe(9)
    expect(Option.getOrUndefined(await Effect.runPromise(runtime.read(QuotaState, "alice")))).toBe(1)
  })

  it("persists durably on disk-backed Turso/SQLite across restarts and atomic generation-swapping rebuilds", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rama-turso-test-"))
    const dbFile = join(dir, "rama.db")

    const mod = await Effect.runPromise(
      defineRamaModule({
        name: "turso-persist",
        depots: [CounterDepot],
        pstates: [CounterPState],
        transformations: [
          defineTransformation({
            id: "Accumulate",
            inputDepots: [CounterDepot],
            inputPStates: [],
            outputPStates: [CounterPState],
            run: (ctx) =>
              Effect.gen(function* () {
                for (const rec of ctx.records(CounterDepot)) {
                  const prev = Option.getOrElse(
                    yield* ctx.read(CounterPState, rec.payload.key),
                    () => ({ total: 0, updates: 0 }),
                  )
                  yield* ctx.write(CounterPState, rec.payload.key, {
                    total: prev.total + rec.payload.delta,
                    updates: prev.updates + 1,
                  })
                }
              }),
          }),
        ],
      }),
    )

    try {
      // Session 1: write 2 events, commit 1, leave 1 pending in durable depot.
      await Effect.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const storage = makeTursoStorage(sql, "persist")
          const runtime = yield* createRamaRuntime(mod, storage)
          yield* runtime.append(
            CounterDepot,
            { key: "soil", delta: 10 },
            { commandId: "p1", ackLevel: "ack" },
          )
          yield* runtime.append(
            CounterDepot,
            { key: "soil", delta: 25 },
            { commandId: "p2", ackLevel: "appendAck" },
          )
        }).pipe(Effect.provide(makeTursoSqlLayer(dbFile))),
      )

      // Session 2 (fresh process/runtime reopening same SQLite file):
      // drains pending event, verifies state, and performs atomic generation rebuild!
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const storage = makeTursoStorage(sql, "persist")
          const runtime = yield* createRamaRuntime(mod, storage)

          const beforeDrain = yield* runtime.read(CounterPState, "soil")
          yield* runtime.drain()
          const afterDrain = yield* runtime.read(CounterPState, "soil")
          const rebuilt = yield* runtime.rebuild(1)
          const afterRebuild = yield* runtime.read(CounterPState, "soil")

          return { beforeDrain, afterDrain, rebuilt, afterRebuild }
        }).pipe(Effect.provide(makeTursoSqlLayer(dbFile))),
      )

      expect(Option.getOrUndefined(result.beforeDrain)).toEqual({ total: 10, updates: 1 })
      expect(Option.getOrUndefined(result.afterDrain)).toEqual({ total: 35, updates: 2 })
      expect(result.rebuilt.matchesPreviousSnapshot).toBe(true)
      expect(result.rebuilt.generation).toBe(2)
      expect(Option.getOrUndefined(result.afterRebuild)).toEqual({ total: 35, updates: 2 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
