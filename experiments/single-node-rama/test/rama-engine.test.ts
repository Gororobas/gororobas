import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, Layer, Option, Schema, SchemaGetter, Stream } from "effect"
import { SqlClient } from "effect/sql"
import { Workflow, WorkflowEngine } from "effect/workflow"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  CommandIdConflictError,
  CommandRejectedError,
  Path,
  RamaRuntime,
  SubindexPath,
  asDepotOffset,
  defineDepot,
  defineGuardedCommand,
  defineKeyValuePState,
  defineMicrobatchTopology,
  defineQueryTopology,
  defineRamaModule,
  defineStage,
  defineSubindexedPState,
  defineVersionedDepot,
  defineWorkflowTask,
  makeMemoryStorage,
  makeRamaRuntime,
  makeTursoSqlLayer,
  makeTursoStorage,
} from "../src/rama/index.js"

const CounterEvent = Schema.Struct({
  key: Schema.NonEmptyString,
  delta: Schema.Int,
})

const CounterDepot = defineDepot("CounterEvent", CounterEvent)
const CounterPState = defineKeyValuePState("Counters", {
  keySchema: Schema.NonEmptyString,
  valueSchema: Schema.Struct({
    total: Schema.Int,
    updates: Schema.Int,
  }),
})
const DoubledPState = defineKeyValuePState("DoubledCounters", {
  keySchema: Schema.NonEmptyString,
  valueSchema: Schema.Int,
})
const AuditDepot = defineDepot(
  "AuditEvent",
  Schema.Struct({ key: Schema.NonEmptyString, total: Schema.Int }),
)
const AuditPState = defineKeyValuePState("Audits", {
  keySchema: Schema.NonEmptyString,
  valueSchema: Schema.Array(Schema.Int),
})

describe("Single-Node Rama Engine (Refactored Effect v4)", () => {
  it.effect(
    "validates DAG acyclicity, single-writer ownership, pure-view no-depot rule, workflow feedback loops, and module.describe() manifest",
    () =>
      Effect.gen(function* () {
        const P1 = defineKeyValuePState("P1", { keySchema: Schema.String, valueSchema: Schema.Int })
        const P2 = defineKeyValuePState("P2", { keySchema: Schema.String, valueSchema: Schema.Int })

        // 1. Cycle rejection
        const cyclic = yield* defineRamaModule({
          name: "cyclic",
          depots: [CounterDepot],
          pstates: [P1, P2],
          topology: defineMicrobatchTopology({
            name: "cyclic",
            stages: [
              defineStage({
                id: "S1",
                kind: "fold",
                inputDepots: [CounterDepot],
                inputPStates: [P2],
                outputPStates: [P1],
                run: () => Effect.void,
              }),
              defineStage({
                id: "S2",
                kind: "view",
                inputDepots: [],
                inputPStates: [P1],
                outputPStates: [P2],
                run: () => Effect.void,
              }),
            ],
          }),
        }).pipe(Effect.result)
        expect(cyclic._tag).toBe("Failure")
        if (cyclic._tag === "Failure") {
          expect(cyclic.failure.errors.some((e) => e.includes("cycle"))).toBe(true)
        }

        // 2. Multiple writers rejection
        const multiWriter = yield* defineRamaModule({
          name: "multi-writer",
          depots: [CounterDepot],
          pstates: [P1],
          topology: defineMicrobatchTopology({
            name: "multi-writer",
            stages: [
              defineStage({
                id: "S1",
                kind: "fold",
                inputDepots: [CounterDepot],
                inputPStates: [],
                outputPStates: [P1],
                run: () => Effect.void,
              }),
              defineStage({
                id: "S2",
                kind: "fold",
                inputDepots: [CounterDepot],
                inputPStates: [],
                outputPStates: [P1],
                run: () => Effect.void,
              }),
            ],
          }),
        }).pipe(Effect.result)
        expect(multiWriter._tag).toBe("Failure")
        if (multiWriter._tag === "Failure") {
          expect(multiWriter.failure.errors.some((e) => e.includes("multiple writers"))).toBe(true)
        }

        // 3. Pure view stage declaring inputDepots -> MUST reject!
        const badView = yield* defineRamaModule({
          name: "bad-view",
          depots: [CounterDepot],
          pstates: [P1],
          topology: defineMicrobatchTopology({
            name: "bad-view",
            stages: [
              defineStage({
                id: "BadView",
                kind: "view",
                inputDepots: [CounterDepot],
                inputPStates: [],
                outputPStates: [P1],
                run: () => Effect.void,
              }),
            ],
          }),
        }).pipe(Effect.result)
        expect(badView._tag).toBe("Failure")
        if (badView._tag === "Failure") {
          expect(badView.failure.errors.some((e) => e.includes("Pure view"))).toBe(true)
        }

        // 4. Async Effect Workflow feedback loop + QueryTopology + describe() manifest -> VALID!
        const FeedbackWorkflow = Workflow.make("FeedbackWf/v1", {
          payload: { key: Schema.NonEmptyString },
          success: Schema.Void,
          error: Schema.Never,
          idempotencyKey: (p) => p.key,
        })
        const FeedbackTask = defineWorkflowTask({
          name: "FeedbackTask",
          workflow: FeedbackWorkflow,
          readPStates: [CounterPState],
          emitDepots: [CounterDepot],
        })
        const ReadCounterQuery = defineQueryTopology({
          name: "ReadCounter",
          readPStates: [CounterPState],
          run: ({ input, read }: { readonly input: string; readonly read: any }) =>
            read(CounterPState, input),
        })

        const valid = yield* defineRamaModule({
          name: "valid-feedback",
          depots: [CounterDepot],
          pstates: [CounterPState],
          topology: defineMicrobatchTopology({
            name: "valid-feedback",
            stages: [
              defineStage({
                id: "Accumulate",
                kind: "fold",
                inputDepots: [CounterDepot],
                inputPStates: [],
                outputPStates: [CounterPState],
                workflows: [FeedbackTask],
                run: () => Effect.void,
              }),
            ],
          }),
          workflowTasks: [FeedbackTask],
          queryTopologies: [ReadCounterQuery],
        })

        expect(valid.graph.topologicalOrder).toEqual(["Accumulate"])
        const manifest = valid.describe()
        expect(manifest.moduleName).toBe("valid-feedback")
        expect(manifest.nodes.some((n) => n.id === "query:ReadCounter")).toBe(true)
        expect(manifest.edges.some((e) => e.kind === "async_workflow")).toBe(true)
      }),
  )

  it.effect(
    "enforces CommandId idempotency, conflict rejection, crash rollback, scoped Stream watchers, Effect Workflows, zero-replay pure-view rebuilds, and rollbackGeneration",
    () =>
      Effect.gen(function* () {
        let workflowExecutions = 0
        let shouldCrash = false

        const AuditWorkflow = Workflow.make("EmitAudit/v1", {
          payload: {
            idempotencyKey: Schema.NonEmptyString,
            key: Schema.NonEmptyString,
            total: Schema.Int,
          },
          success: Schema.Void,
          error: Schema.Never,
          idempotencyKey: (p) => p.idempotencyKey,
        })

        const AuditTask = defineWorkflowTask({
          name: "EmitAudit",
          workflow: AuditWorkflow,
          readPStates: [CounterPState],
          emitDepots: [AuditDepot],
        })

        const mod = yield* defineRamaModule({
          name: "counter-app",
          depots: [CounterDepot, AuditDepot],
          pstates: [CounterPState, DoubledPState, AuditPState],
          topology: defineMicrobatchTopology({
            name: "counter-topo",
            stages: [
              defineStage({
                id: "UpdateCounters",
                kind: "fold",
                inputDepots: [CounterDepot],
                inputPStates: [],
                outputPStates: [CounterPState],
                workflows: [AuditTask],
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
                      const idempotencyKey = `audit:${rec.offset}`
                      yield* ctx.enqueueWorkflow(AuditTask, {
                        idempotencyKey,
                        payload: { idempotencyKey, key: rec.payload.key, total: next.total },
                      })
                    }
                  }),
              }),
              defineStage({
                id: "ComputeDoubled",
                kind: "view",
                inputDepots: [],
                inputPStates: [CounterPState],
                outputPStates: [DoubledPState],
                run: (ctx) =>
                  Effect.gen(function* () {
                    const keys = ctx.deltaKeys(CounterPState)
                    if (keys.size === 0) {
                      const all = yield* ctx.readAll(CounterPState)
                      for (const [k, v] of all) {
                        yield* ctx.write(DoubledPState, k, v.total * 2)
                      }
                      return
                    }
                    for (const k of keys) {
                      const val = yield* ctx.read(CounterPState, k)
                      if (Option.isSome(val)) {
                        yield* ctx.write(DoubledPState, k, val.value.total * 2)
                      }
                    }
                  }),
              }),
              defineStage({
                id: "RecordAudits",
                kind: "fold",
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
          }),
          workflowTasks: [AuditTask],
        })

        const storage = makeMemoryStorage({
          shouldFailBeforeCommit: () => (shouldCrash ? "injected crash" : undefined),
        })
        const runtime = yield* makeRamaRuntime(mod, storage)

        const wfLayer = AuditWorkflow.toLayer((payload) =>
          Effect.gen(function* () {
            const rt = yield* RamaRuntime
            workflowExecutions += 1
            yield* rt
              .append(
                AuditDepot,
                { key: payload.key, total: payload.total },
                { commandId: `audit-cmd:${payload.idempotencyKey}`, ackLevel: "appendAck" },
              )
              .pipe(Effect.orDie)
          }),
        ).pipe(
          Layer.provide(Layer.succeed(RamaRuntime, runtime)),
          Layer.provideMerge(WorkflowEngine.layerMemory),
        )

        yield* Effect.gen(function* () {
          // Fork a scoped reactive Stream watcher on CounterPState["k1"]
          const watcherFiber = yield* runtime
            .watch(CounterPState, "k1")
            .pipe(Stream.take(2), Stream.runCollect, Effect.forkScoped)

          // Let subscription attach before emitting
          yield* Effect.yieldNow

          // 1. Ack append -> linearizable read sees total=5 & doubled=10
          const r1 = yield* runtime.append(
            CounterDepot,
            { key: "k1", delta: 5 },
            { commandId: "cmd-1", ackLevel: "ack" },
          )
          expect(r1).toEqual({ offset: 1, deduplicated: false })
          expect(Option.getOrUndefined(yield* runtime.read(DoubledPState, "k1"))).toBe(10)

          // 2. Idempotent retry
          const r1Retry = yield* runtime.append(
            CounterDepot,
            { key: "k1", delta: 5 },
            { commandId: "cmd-1", ackLevel: "ack" },
          )
          expect(r1Retry).toEqual({ offset: 1, deduplicated: true })

          // 3. Conflicting retry -> CommandIdConflictError
          const conflict = yield* runtime
            .append(CounterDepot, { key: "k1", delta: 99 }, { commandId: "cmd-1", ackLevel: "appendAck" })
            .pipe(Effect.result)
          expect(conflict._tag).toBe("Failure")
          if (conflict._tag === "Failure") {
            expect(conflict.failure).toBeInstanceOf(CommandIdConflictError)
          }

          // 4. Pre-commit crash rollback
          yield* runtime.append(
            CounterDepot,
            { key: "k1", delta: 7 },
            { commandId: "cmd-2", ackLevel: "appendAck" },
          )
          shouldCrash = true
          const crashed = yield* runtime.processMicrobatch().pipe(Effect.result)
          expect(crashed._tag).toBe("Failure")
          expect(yield* storage.getCommittedOffset()).toBe(1)

          // 5. Recovery
          shouldCrash = false
          yield* runtime.drain()
          expect(yield* storage.getCommittedOffset()).toBe(2)

          // Verify reactive watcher received both committed updates
          const watched = yield* Fiber.join(watcherFiber)
          expect(watched.map((w) => Option.getOrUndefined(w.current)?.total)).toEqual([5, 12])

          // 6. Dispatch real Effect Workflows from outbox!
          const sweep = yield* runtime.dispatchWorkflows()
          expect(sweep.completed).toBe(2)
          expect(workflowExecutions).toBe(2)
          yield* runtime.drain()
          expect(Option.getOrUndefined(yield* runtime.read(AuditPState, "k1"))).toEqual([5, 12])

          // 7. Pure-view ZERO-REPLAY selective rebuild!
          const viewRebuild = yield* runtime.rebuild({
            targetStageIds: ["ComputeDoubled"],
            keepPreviousGeneration: true,
          })
          expect(viewRebuild.mode).toBe("pure_view_zero_replay")
          expect(viewRebuild.depotRecordsReplayed).toBe(0)
          expect(viewRebuild.matchesPreviousSnapshot).toBe(true)
          expect(viewRebuild.generation).toBe(2)
          expect(viewRebuild.previousGeneration).toBe(1)
          expect(workflowExecutions).toBe(2) // workflows suppressed!

          // 8. Instant rollback to retained generation 1!
          const rolledBack = yield* runtime.rollbackGeneration()
          expect(rolledBack).toBe(1)
          expect(Option.getOrUndefined(yield* runtime.read(DoubledPState, "k1"))).toBe(24)

          // 9. Full rebuild from offset 0
          const fullRebuild = yield* runtime.rebuild({ batchSize: 1 })
          expect(fullRebuild.mode).toBe("full_depot_replay")
          expect(fullRebuild.matchesPreviousSnapshot).toBe(true)
          expect(workflowExecutions).toBe(2)

          // 10. Path navigator select
          const totals = yield* runtime.select(CounterPState, "k1", Path.field("total"))
          expect(totals).toEqual([12])
        }).pipe(Effect.provide(wfLayer))
      }),
  )

  it.effect(
    "closes the TOCTOU hole: concurrent append(BLOCK) cannot interleave inside runGuardedCommand",
    () =>
      Effect.gen(function* () {
        const BlockDepot = defineDepot("BlockUser", Schema.Struct({ user: Schema.NonEmptyString }))
        const VouchDepot = defineDepot("VouchUser", Schema.Struct({ user: Schema.NonEmptyString }))
        const BlockedState = defineKeyValuePState("Blocked", {
          keySchema: Schema.NonEmptyString,
          valueSchema: Schema.Boolean,
        })
        const VouchCount = defineKeyValuePState("VouchCount", {
          keySchema: Schema.NonEmptyString,
          valueSchema: Schema.Int,
        })

        const GuardedVouch = defineGuardedCommand<
          "GuardedVouch",
          { readonly user: string; readonly cmdId: string },
          { readonly offset: import("../src/rama/index.js").DepotOffset; readonly deduplicated: boolean },
          readonly [typeof BlockedState, typeof VouchCount],
          readonly [typeof VouchDepot]
        >({
          name: "GuardedVouch",
          readPStates: [BlockedState, VouchCount],
          emitDepots: [VouchDepot],
          run: ({ input, read, emit }) =>
            Effect.gen(function* () {
              const isBlocked = Option.getOrElse(yield* read(BlockedState, input.user), () => false)
              if (isBlocked) {
                return yield* Effect.fail(
                  new CommandRejectedError({ commandName: "GuardedVouch", reason: "blocked" }),
                )
              }
              const used = Option.getOrElse(yield* read(VouchCount, input.user), () => 0)
              if (used >= 1) {
                return yield* Effect.fail(
                  new CommandRejectedError({ commandName: "GuardedVouch", reason: "quota" }),
                )
              }
              return yield* emit(VouchDepot, { user: input.user }, input.cmdId)
            }),
        })

        const mod = yield* defineRamaModule({
          name: "toctou-test",
          depots: [BlockDepot, VouchDepot],
          pstates: [BlockedState, VouchCount],
          topology: defineMicrobatchTopology({
            name: "toctou-topo",
            stages: [
              defineStage({
                id: "Apply",
                kind: "fold",
                inputDepots: [BlockDepot, VouchDepot],
                inputPStates: [],
                outputPStates: [BlockedState, VouchCount],
                run: (ctx) =>
                  Effect.gen(function* () {
                    for (const item of ctx.recordsInOrder([BlockDepot, VouchDepot])) {
                      if (item.depot === "BlockUser") {
                        yield* ctx.write(BlockedState, item.record.payload.user, true)
                      } else {
                        const prev = Option.getOrElse(
                          yield* ctx.read(VouchCount, item.record.payload.user),
                          () => 0,
                        )
                        yield* ctx.write(VouchCount, item.record.payload.user, prev + 1)
                      }
                    }
                  }),
              }),
            ],
          }),
          guardedCommands: [GuardedVouch],
        })

        const storage = makeMemoryStorage()
        const runtime = yield* makeRamaRuntime(mod, storage)

        // Race a plain `append(BlockUser)` concurrently against 10 `runGuardedCommand(GuardedVouch)`!
        const blockFiber = yield* runtime
          .append(BlockDepot, { user: "alice" }, { commandId: "blk-1", ackLevel: "appendAck" })
          .pipe(Effect.forkScoped)
        const vouchFibers = yield* Effect.all(
          Array.from({ length: 10 }, (_, idx) =>
            runtime
              .runGuardedCommand(GuardedVouch, { user: "alice", cmdId: `v-${idx}` })
              .pipe(
                Effect.map(() => "OK" as const),
                Effect.catchTag("CommandRejectedError", () => Effect.succeed("REJECTED" as const)),
                Effect.forkScoped,
              ),
          ),
        )

        yield* Fiber.join(blockFiber)
        const vouchResults = yield* Effect.all(vouchFibers.map((f) => Fiber.join(f)))
        yield* runtime.drain()

        // Invariant: at most 1 VouchUser succeeded, AND no VouchUser offset ever appears AFTER BlockUser!
        expect(vouchResults.filter((r) => r === "OK").length).toBeLessThanOrEqual(1)
        const allRecords = yield* storage.readDepotRange({
          afterOffset: asDepotOffset(0),
          limit: 100,
        })
        const blockRec = allRecords.find((r) => r.depot === "BlockUser")
        const vouchRecs = allRecords.filter((r) => r.depot === "VouchUser")
        expect(blockRec).toBeDefined()
        for (const v of vouchRecs) {
          expect(v.offset).toBeLessThan(blockRec!.offset)
        }
      }),
  )

  it.effect(
    "handles SQLite AUTOINCREMENT offset gaps without over-replaying during rebuild, quarantines poison records, and upcasts versioned depots V1->V2",
    () =>
      Effect.gen(function* () {
        const ItemV1 = Schema.Struct({ key: Schema.NonEmptyString, amount: Schema.Int })
        const ItemV2 = Schema.Struct({
          key: Schema.NonEmptyString,
          amount: Schema.Int,
          unit: Schema.NonEmptyString,
        })
        const ItemV1ToV2 = ItemV1.pipe(
          Schema.decodeTo(ItemV2, {
            decode: SchemaGetter.transform((v1) => ({
              key: v1.key,
              amount: v1.amount,
              unit: "cm",
            })),
            encode: SchemaGetter.transform((v2) => ({ key: v2.key, amount: v2.amount })),
          }),
        )

        const VersionedDepot = defineVersionedDepot("Measure", {
          currentVersion: 2,
          current: ItemV2,
          upcasters: { 1: ItemV1ToV2 },
        })
        const SubPState = defineSubindexedPState("MeasuresByKey", {
          partitionKeySchema: Schema.NonEmptyString,
          subKeySchema: Schema.NonEmptyString,
          valueSchema: Schema.Struct({ amount: Schema.Int, unit: Schema.NonEmptyString }),
        })

        const mod = yield* defineRamaModule({
          name: "gap-poison-version",
          depots: [VersionedDepot],
          pstates: [SubPState],
          topology: defineMicrobatchTopology({
            name: "gpv",
            stages: [
              defineStage({
                id: "Store",
                kind: "fold",
                inputDepots: [VersionedDepot],
                inputPStates: [],
                outputPStates: [SubPState],
                run: (ctx) =>
                  Effect.gen(function* () {
                    for (const rec of ctx.records(VersionedDepot)) {
                      yield* ctx.writeSubkey(SubPState, rec.payload.key, `o${rec.offset}`, {
                        amount: rec.payload.amount,
                        unit: rec.payload.unit,
                      })
                    }
                  }),
              }),
            ],
          }),
        })

        // Inject offset gaps of 3 (offsets: 3, 6, 9, 12) to verify gap-safe rebuild upper bound!
        const storage = makeMemoryStorage({ nextOffsetGap: () => 3 })
        const runtime = yield* makeRamaRuntime(mod, storage, { onPoisonRecord: "quarantine" })

        // 1. Insert a historical V1 record directly into storage (offset 3)
        yield* storage.appendDepotRecord({
          depot: "Measure",
          schemaVersion: 1,
          commandId: "v1-row",
          payloadJson: JSON.stringify({ key: "k1", amount: 42 }),
          appendedAtMs: 1_000,
          traceParent: null,
        })
        // 2. Insert a corrupt poison record (offset 6)
        yield* storage.appendDepotRecord({
          depot: "Measure",
          schemaVersion: 2,
          commandId: "poison-row",
          payloadJson: "{invalid-json",
          appendedAtMs: 2_000,
          traceParent: null,
        })
        // 3. Append a valid V2 record committed (offset 9)
        const r3 = yield* runtime.append(
          VersionedDepot,
          { key: "k1", amount: 100, unit: "mm" },
          { commandId: "v2-row", ackLevel: "ack" },
        )
        expect(r3.offset).toBe(9)

        // 4. Append a FUTURE uncommitted record (offset 12)
        const r4 = yield* runtime.append(
          VersionedDepot,
          { key: "k1", amount: 999, unit: "m" },
          { commandId: "future-row", ackLevel: "appendAck" },
        )
        expect(r4.offset).toBe(12)

        // Verify poison was quarantined without halting offset 9!
        const poison = yield* storage.listPoisonRecords()
        expect(poison.length).toBe(1)
        expect(poison[0]?.commandId).toBe("poison-row")

        // Verify V1 upcasted cleanly and pushed-down SubindexPath.subkey works!
        const v1Amount = yield* runtime.selectSubindex(
          SubPState,
          "k1",
          SubindexPath.subkey("o3", Path.field("amount")),
        )
        expect(v1Amount).toEqual([42])
        const v1Unit = yield* runtime.selectSubindex(
          SubPState,
          "k1",
          SubindexPath.subkey("o3", Path.field("unit")),
        )
        expect(v1Unit).toEqual(["cm"])

        // Rebuild at committedOffset=9 with offset gaps present: MUST NOT over-replay offset 12!
        const rebuilt = yield* runtime.rebuild({ batchSize: 10 })
        expect(rebuilt.targetOffset).toBe(9)
        expect(rebuilt.matchesPreviousSnapshot).toBe(true)
        const futureEntry = yield* runtime.readSubkey(SubPState, "k1", "o12")
        expect(Option.isNone(futureEntry)).toBe(true)
      }),
  )

  it.live(
    "isolates multiple topologies sharing one disk-backed Turso/SQLite file across restarts and generation rebuilds",
    () =>
      Effect.gen(function* () {
        const dir = mkdtempSync(join(tmpdir(), "rama-turso-multi-"))
        const dbFile = join(dir, "rama.db")

        const mod = yield* defineRamaModule({
          name: "turso-persist",
          depots: [CounterDepot],
          pstates: [CounterPState],
          topology: defineMicrobatchTopology({
            name: "persist",
            stages: [
              defineStage({
                id: "Accumulate",
                kind: "fold",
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
        })

        yield* Effect.ensuring(
          Effect.gen(function* () {
            // Session 1: write to BOTH topology A and topology B in the SAME SQLite DB!
            yield* Effect.scoped(
              Effect.gen(function* () {
                const sql = yield* SqlClient.SqlClient
                const rtA = yield* makeRamaRuntime(mod, makeTursoStorage(sql, "topo-a"))
                const rtB = yield* makeRamaRuntime(mod, makeTursoStorage(sql, "topo-b"))

                yield* rtA.append(CounterDepot, { key: "soil", delta: 10 }, { commandId: "a1" })
                yield* rtB.append(CounterDepot, { key: "soil", delta: 77 }, { commandId: "b1" })
                // Rebuild topo-a with keepPreviousGeneration=false -> MUST NOT wipe topo-b!
                yield* rtA.rebuild({ batchSize: 1, keepPreviousGeneration: false })

                expect(Option.getOrUndefined(yield* rtA.read(CounterPState, "soil"))).toEqual({
                  total: 10,
                  updates: 1,
                })
                expect(Option.getOrUndefined(yield* rtB.read(CounterPState, "soil"))).toEqual({
                  total: 77,
                  updates: 1,
                })
              }).pipe(Effect.provide(makeTursoSqlLayer(dbFile))),
            )

            // Session 2: reopen fresh from disk and verify both topologies survived intact!
            yield* Effect.scoped(
              Effect.gen(function* () {
                const sql = yield* SqlClient.SqlClient
                const rtA = yield* makeRamaRuntime(mod, makeTursoStorage(sql, "topo-a"))
                const rtB = yield* makeRamaRuntime(mod, makeTursoStorage(sql, "topo-b"))

                expect(Option.getOrUndefined(yield* rtA.read(CounterPState, "soil"))).toEqual({
                  total: 10,
                  updates: 1,
                })
                expect(Option.getOrUndefined(yield* rtB.read(CounterPState, "soil"))).toEqual({
                  total: 77,
                  updates: 1,
                })
              }).pipe(Effect.provide(makeTursoSqlLayer(dbFile))),
            )
          }),
          Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
        )
      }),
  )
})
