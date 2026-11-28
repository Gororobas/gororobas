import { Cause, Clock, Deferred, Effect, Option, Schema, Semaphore } from "effect"

import {
  type AckLevel,
  type Depot,
  type DepotRecord,
  type DepotRef,
  canonicalJson,
} from "./depot.js"
import {
  CodecError,
  CommandIdConflictError,
  CommandRejectedError,
  GraphValidationError,
  OffsetOutOfRangeError,
  OwnershipViolationError,
  StorageFaultError,
} from "./errors.js"
import { type ValidatedTopologyGraph, validateTopologyGraph } from "./graph.js"
import {
  type PState,
  type PStateRef,
  type PathNavigator,
  decodePStateKey,
  decodePStateValue,
  encodePStateValue,
} from "./pstate.js"
import type {
  CommittedSnapshot,
  OutboxIntentInput,
  OutboxIntentRecord,
  PStateMutation,
  RamaStorage,
  RawDepotRecord,
} from "./storage.js"

export interface ReactiveTriggerRef {
  readonly _tag: "ReactiveTrigger"
  readonly name: string
  readonly readPStates: readonly PStateRef[]
  readonly emitDepots: readonly DepotRef[]
  readonly maxRetries: number
  readonly runRaw: (input: {
    readonly intent: OutboxIntentRecord
    readonly readPState: <Name extends string, K extends string, V, VE>(
      pstate: PState<Name, K, V, VE>,
      key: K,
    ) => Effect.Effect<Option.Option<V>, StorageFaultError | CodecError>
    readonly emit: <Name extends string, A, E>(
      depot: Depot<Name, A, E>,
      payload: NoInfer<A>,
      commandId: string,
    ) => Effect.Effect<
      { readonly offset: number; readonly deduplicated: boolean },
      CommandIdConflictError | StorageFaultError | CodecError
    >
  }) => Effect.Effect<void, TriggerExecutionError | CommandIdConflictError | StorageFaultError | CodecError>
}

export interface TriggerExecutionError {
  readonly permanent: boolean
  readonly message: string
}

export interface ReactiveTriggerDefinition<Name extends string, P, PE> extends ReactiveTriggerRef {
  readonly name: Name
  readonly payloadSchema: Schema.Codec<P, PE, never, never>
}

export function defineReactiveTrigger<Name extends string, P, PE>(options: {
  readonly name: Name
  readonly payloadSchema: Schema.Codec<P, PE, never, never>
  readonly readPStates: readonly PStateRef[]
  readonly emitDepots: readonly DepotRef[]
  readonly maxRetries?: number
  readonly run: (ctx: {
    readonly idempotencyKey: string
    readonly sourceOffset: number
    readonly payload: P
    readonly read: <PN extends string, K extends string, V, VE>(
      pstate: PState<PN, K, V, VE>,
      key: K,
    ) => Effect.Effect<Option.Option<V>, StorageFaultError | CodecError>
    readonly emit: <DN extends string, A, E>(
      depot: Depot<DN, A, E>,
      payload: A,
      commandId: string,
    ) => Effect.Effect<
      { readonly offset: number; readonly deduplicated: boolean },
      CommandIdConflictError | StorageFaultError | CodecError
    >
  }) => Effect.Effect<void, TriggerExecutionError | CommandIdConflictError | StorageFaultError | CodecError>
}): ReactiveTriggerDefinition<Name, P, PE> {
  const allowedDepots = new Set(options.emitDepots.map((depot) => depot.name))
  return {
    _tag: "ReactiveTrigger",
    name: options.name,
    payloadSchema: options.payloadSchema,
    readPStates: options.readPStates,
    emitDepots: options.emitDepots,
    maxRetries: options.maxRetries ?? 3,
    runRaw: ({ intent, readPState, emit }) =>
      Effect.gen(function* () {
        let payload: P
        try {
          const parsed: unknown = JSON.parse(intent.payloadJson)
          payload = Schema.decodeUnknownSync(options.payloadSchema)(parsed)
        } catch (cause) {
          return yield* Effect.fail<TriggerExecutionError>({
            permanent: true,
            message: `Failed to decode trigger payload: ${cause instanceof Error ? cause.message : String(cause)}`,
          })
        }
        yield* options.run({
          idempotencyKey: intent.idempotencyKey,
          sourceOffset: intent.sourceOffset,
          payload,
          read: readPState,
          emit: (depot, value, commandId) => {
            if (!allowedDepots.has(depot.name)) {
              return Effect.fail(
                new StorageFaultError({
                  operation: `trigger:${options.name}`,
                  message: `Trigger "${options.name}" is not declared to emit to depot "${depot.name}"`,
                }),
              )
            }
            return emit(depot, value, commandId)
          },
        })
      }),
  }
}

export interface GuardedCommandContext<Input> {
  readonly input: Input
  readonly nowMs: number
  readonly read: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
    key: K,
  ) => Effect.Effect<Option.Option<V>, StorageFaultError | CodecError>
  readonly readAll: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
  ) => Effect.Effect<ReadonlyMap<K, V>, StorageFaultError | CodecError>
  readonly emit: <Name extends string, A, E>(
    depot: Depot<Name, A, E>,
    payload: A,
    commandId: string,
  ) => Effect.Effect<
    { readonly offset: number; readonly deduplicated: boolean },
    CommandIdConflictError | StorageFaultError | CodecError
  >
}

export interface GuardedCommandRef {
  readonly _tag: "GuardedCommand"
  readonly name: string
  readonly readPStates: readonly PStateRef[]
  readonly emitDepots: readonly DepotRef[]
}

export interface GuardedCommandDefinition<Name extends string, Input, Output>
  extends GuardedCommandRef {
  readonly name: Name
  readonly run: (
    ctx: GuardedCommandContext<Input>,
  ) => Effect.Effect<
    Output,
    CommandRejectedError | CommandIdConflictError | StorageFaultError | CodecError
  >
}

export function defineGuardedCommand<Name extends string, Input, Output>(options: {
  readonly name: Name
  readonly readPStates: readonly PStateRef[]
  readonly emitDepots: readonly DepotRef[]
  readonly run: (
    ctx: GuardedCommandContext<Input>,
  ) => Effect.Effect<
    Output,
    CommandRejectedError | CommandIdConflictError | StorageFaultError | CodecError
  >
}): GuardedCommandDefinition<Name, Input, Output> {
  return {
    _tag: "GuardedCommand",
    name: options.name,
    readPStates: options.readPStates,
    emitDepots: options.emitDepots,
    run: options.run,
  }
}

export interface TransformationContext {
  /** Records from `depot` arriving in the current microbatch, in strict offset order. */
  readonly records: <Name extends string, A, E>(
    depot: Depot<Name, A, E>,
  ) => readonly DepotRecord<A>[]
  /** Keys modified in `pstate` by upstream transformations earlier in this microbatch. */
  readonly changedKeys: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
  ) => ReadonlySet<K>
  readonly read: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
    key: K,
  ) => Effect.Effect<Option.Option<V>, OwnershipViolationError | StorageFaultError | CodecError>
  readonly readAll: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
  ) => Effect.Effect<ReadonlyMap<K, V>, OwnershipViolationError | StorageFaultError | CodecError>
  readonly write: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
    key: K,
    value: V,
  ) => Effect.Effect<void, OwnershipViolationError | CodecError>
  readonly remove: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
    key: K,
  ) => Effect.Effect<void, OwnershipViolationError>
  readonly transform: <Name extends string, K extends string, V, VE, Focus>(
    pstate: PState<Name, K, V, VE>,
    key: K,
    path: PathNavigator<V, Focus>,
    fn: (focus: Focus) => Focus,
  ) => Effect.Effect<boolean, OwnershipViolationError | StorageFaultError | CodecError>
  /**
   * Stages a reactive trigger intent into the transactional outbox.
   * Atomically committed with the microbatch; automatically suppressed during rebuilds.
   */
  readonly emitTrigger: <Name extends string, P, PE>(
    trigger: ReactiveTriggerDefinition<Name, P, PE>,
    options: {
      readonly idempotencyKey: string
      readonly sourceOffset: number
      readonly payload: P
    },
  ) => Effect.Effect<void, CodecError>
  /** True during a versioned rebuild from offset 0. */
  readonly isRebuilding: boolean
}

export interface TransformationDefinition {
  readonly id: string
  readonly inputDepots: readonly DepotRef[]
  readonly inputPStates: readonly PStateRef[]
  readonly outputPStates: readonly PStateRef[]
  readonly triggers?: readonly ReactiveTriggerRef[]
  readonly run: (
    ctx: TransformationContext,
  ) => Effect.Effect<void, OwnershipViolationError | StorageFaultError | CodecError>
}

export function defineTransformation(
  definition: TransformationDefinition,
): TransformationDefinition {
  return definition
}

export interface RamaModuleDefinition {
  readonly name: string
  readonly depots: readonly DepotRef[]
  readonly pstates: readonly PStateRef[]
  readonly transformations: readonly TransformationDefinition[]
  readonly triggers?: readonly ReactiveTriggerRef[]
  readonly guardedCommands?: readonly GuardedCommandRef[]
}

export interface ValidatedRamaModule {
  readonly definition: RamaModuleDefinition
  readonly graph: ValidatedTopologyGraph
  readonly depotsByName: ReadonlyMap<string, DepotRef>
  readonly pstatesByName: ReadonlyMap<string, PStateRef>
  readonly transformationsById: ReadonlyMap<string, TransformationDefinition>
  readonly triggersByName: ReadonlyMap<string, ReactiveTriggerRef>
  readonly guardedCommandsByName: ReadonlyMap<string, GuardedCommandRef>
}

export function defineRamaModule(
  definition: RamaModuleDefinition,
): Effect.Effect<ValidatedRamaModule, GraphValidationError> {
  const triggers = definition.triggers ?? []
  const guardedCommands = definition.guardedCommands ?? []

  return validateTopologyGraph({
    depotNames: definition.depots.map((depot) => depot.name),
    pstateNames: definition.pstates.map((pstate) => pstate.name),
    transformations: definition.transformations.map((transformation) => ({
      id: transformation.id,
      inputDepots: transformation.inputDepots.map((depot) => depot.name),
      inputPStates: transformation.inputPStates.map((pstate) => pstate.name),
      outputPStates: transformation.outputPStates.map((pstate) => pstate.name),
      triggers: (transformation.triggers ?? []).map((trigger) => trigger.name),
    })),
    triggers: triggers.map((trigger) => ({
      name: trigger.name,
      readPStates: trigger.readPStates.map((pstate) => pstate.name),
      emitDepots: trigger.emitDepots.map((depot) => depot.name),
    })),
    guardedCommands: guardedCommands.map((command) => ({
      name: command.name,
      readPStates: command.readPStates.map((pstate) => pstate.name),
      emitDepots: command.emitDepots.map((depot) => depot.name),
    })),
  }).pipe(
    Effect.map((graph) => ({
      definition,
      graph,
      depotsByName: new Map(definition.depots.map((depot) => [depot.name, depot])),
      pstatesByName: new Map(definition.pstates.map((pstate) => [pstate.name, pstate])),
      transformationsById: new Map(
        definition.transformations.map((transformation) => [transformation.id, transformation]),
      ),
      triggersByName: new Map(triggers.map((trigger) => [trigger.name, trigger])),
      guardedCommandsByName: new Map(guardedCommands.map((command) => [command.name, command])),
    })),
  )
}

export interface ReactiveProxy<V> {
  readonly deref: () => Option.Option<V>
  readonly unsubscribe: () => void
}

export interface MicrobatchResult {
  readonly processed: number
  readonly fromOffset: number
  readonly toOffset: number
  readonly committedMutations: number
  readonly stagedOutboxIntents: number
}

export interface RebuildResult {
  readonly targetOffset: number
  readonly generation: number
  readonly matchesPreviousSnapshot: boolean
}

export interface TriggerSweepResult {
  readonly attempted: number
  readonly completed: number
  readonly failedTransient: number
  readonly failedPermanent: number
}

export interface RamaRuntimeOptions {
  readonly defaultBatchSize?: number
}

export interface RamaRuntime {
  readonly module: ValidatedRamaModule
  readonly storage: RamaStorage

  readonly append: <Name extends string, A, E>(
    depot: Depot<Name, A, E>,
    payload: NoInfer<A>,
    options: {
      readonly commandId: string
      readonly ackLevel?: AckLevel
      readonly timestampMs?: number
    },
  ) => Effect.Effect<
    { readonly offset: number; readonly deduplicated: boolean },
    CommandIdConflictError | StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError
  >

  readonly processMicrobatch: (
    maxBatchSize?: number,
  ) => Effect.Effect<
    MicrobatchResult,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError
  >

  readonly drain: (
    maxBatchSize?: number,
  ) => Effect.Effect<
    { readonly batches: number; readonly totalRecords: number; readonly committedOffset: number },
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError
  >

  readonly processTriggers: () => Effect.Effect<
    TriggerSweepResult,
    StorageFaultError | CodecError | CommandIdConflictError
  >

  readonly runGuardedCommand: <Name extends string, Input, Output>(
    command: GuardedCommandDefinition<Name, Input, Output>,
    input: Input,
    options?: { readonly nowMs?: number },
  ) => Effect.Effect<
    Output,
    | CommandRejectedError
    | CommandIdConflictError
    | StorageFaultError
    | CodecError
    | OwnershipViolationError
    | OffsetOutOfRangeError
  >

  readonly read: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
    key: K,
    options?: { readonly minOffset?: number },
  ) => Effect.Effect<
    Option.Option<V>,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError
  >

  readonly readAll: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
    options?: { readonly minOffset?: number },
  ) => Effect.Effect<
    ReadonlyMap<K, V>,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError
  >

  readonly select: <Name extends string, K extends string, V, VE, Focus>(
    pstate: PState<Name, K, V, VE>,
    key: K,
    path: PathNavigator<V, Focus>,
    options?: { readonly minOffset?: number },
  ) => Effect.Effect<
    readonly Focus[],
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError
  >

  readonly subscribe: <Name extends string, K extends string, V, VE>(
    pstate: PState<Name, K, V, VE>,
    key: K,
    listener: (change: {
      readonly offset: number
      readonly previous: Option.Option<V>
      readonly current: Option.Option<V>
    }) => void,
  ) => Effect.Effect<ReactiveProxy<V>, StorageFaultError | CodecError>

  readonly waitForOffset: (
    minOffset: number,
  ) => Effect.Effect<
    number,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError
  >

  readonly rebuild: (
    batchSize?: number,
  ) => Effect.Effect<
    RebuildResult,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError
  >

  readonly snapshot: () => Effect.Effect<CommittedSnapshot, StorageFaultError>
}

interface AckWaiter {
  readonly offset: number
  readonly deferred: Deferred.Deferred<number>
}

interface KeySubscription {
  readonly pstateName: string
  readonly key: string
  readonly onRawChange: (offset: number, previousJson: string | undefined, nextJson: string | undefined) => void
}

function snapshotsEqual(
  left: ReadonlyMap<string, ReadonlyMap<string, string>>,
  right: ReadonlyMap<string, ReadonlyMap<string, string>>,
): boolean {
  const allPStates = new Set([...left.keys(), ...right.keys()])
  for (const name of allPStates) {
    const leftMap = left.get(name) ?? new Map<string, string>()
    const rightMap = right.get(name) ?? new Map<string, string>()
    if (leftMap.size !== rightMap.size) return false
    for (const [key, value] of leftMap) {
      if (rightMap.get(key) !== value) return false
    }
  }
  return true
}

/**
 * Instantiates a Single-Node Rama runtime over any `RamaStorage` (Turso/SQLite or Memory).
 */
export function createRamaRuntime(
  module: ValidatedRamaModule,
  storage: RamaStorage,
  options: RamaRuntimeOptions = {},
): Effect.Effect<RamaRuntime, StorageFaultError> {
  return Effect.gen(function* () {
    yield* storage.initialize()

    const defaultBatchSize = options.defaultBatchSize ?? 64
    const microbatchGate = Semaphore.makeUnsafe(1)
    const commandGate = Semaphore.makeUnsafe(1)
    const ackWaiters = new Set<AckWaiter>()
    const subscriptions = new Set<KeySubscription>()

    const notifyAckWaiters = (committedOffset: number) =>
      Effect.gen(function* () {
        for (const waiter of [...ackWaiters]) {
          if (committedOffset >= waiter.offset) {
            ackWaiters.delete(waiter)
            yield* Deferred.succeed(waiter.deferred, committedOffset)
          }
        }
      })

    /**
     * Pure microbatch staging pass over a given base PState map (used by BOTH
     * live microbatch execution and versioned rebuilds from offset 0!).
     */
    const runBatchAgainstOverlay = (input: {
      readonly rawRecords: readonly RawDepotRecord[]
      readonly baseReadEntry: (
        pstateName: string,
        key: string,
      ) => Effect.Effect<string | undefined, StorageFaultError>
      readonly baseReadEntries: (
        pstateName: string,
      ) => Effect.Effect<ReadonlyMap<string, string>, StorageFaultError>
      readonly isRebuilding: boolean
    }) =>
      Effect.gen(function* () {
        // Group decoded records by depot name.
        const recordsByDepot = new Map<string, DepotRecord<unknown>[]>()
        const touchedDepots = new Set<string>()
        for (const raw of input.rawRecords) {
          const depot = module.depotsByName.get(raw.depot)
          if (depot === undefined) continue
          const decoded = depot.decodeJson(raw.payloadJson)
          const bucket = recordsByDepot.get(raw.depot) ?? []
          bucket.push({
            offset: raw.offset,
            depot: raw.depot,
            commandId: raw.commandId,
            payload: decoded,
            appendedAtMs: raw.appendedAtMs,
          })
          recordsByDepot.set(raw.depot, bucket)
          touchedDepots.add(raw.depot)
        }

        // Overlay maps pstateName -> key -> (string for put, null for delete).
        const overlay = new Map<string, Map<string, string | null>>()
        const fullCache = new Map<string, Map<string, string>>()
        const dirtyKeysByPState = new Map<string, Set<string>>()
        const stagedOutbox: OutboxIntentInput[] = []
        const stagedOutboxKeys = new Set<string>()

        const readRawEntry = (pstateName: string, key: string) =>
          Effect.gen(function* () {
            const stagedTable = overlay.get(pstateName)
            if (stagedTable !== undefined && stagedTable.has(key)) {
              const stagedValue = stagedTable.get(key)
              return stagedValue === null ? undefined : stagedValue
            }
            const cached = fullCache.get(pstateName)
            if (cached !== undefined) {
              return cached.get(key)
            }
            return yield* input.baseReadEntry(pstateName, key)
          })

        const readRawEntries = (pstateName: string) =>
          Effect.gen(function* () {
            let base = fullCache.get(pstateName)
            if (base === undefined) {
              const loaded = yield* input.baseReadEntries(pstateName)
              base = new Map(loaded)
              fullCache.set(pstateName, base)
            }
            const merged = new Map(base)
            const stagedTable = overlay.get(pstateName)
            if (stagedTable !== undefined) {
              for (const [key, value] of stagedTable) {
                if (value === null) merged.delete(key)
                else merged.set(key, value)
              }
            }
            return merged
          })

        const writeRawEntry = (pstateName: string, key: string, valueJson: string) => {
          let stagedTable = overlay.get(pstateName)
          if (stagedTable === undefined) {
            stagedTable = new Map<string, string | null>()
            overlay.set(pstateName, stagedTable)
          }
          stagedTable.set(key, valueJson)

          let dirty = dirtyKeysByPState.get(pstateName)
          if (dirty === undefined) {
            dirty = new Set<string>()
            dirtyKeysByPState.set(pstateName, dirty)
          }
          dirty.add(key)
        }

        const deleteRawEntry = (pstateName: string, key: string) => {
          let stagedTable = overlay.get(pstateName)
          if (stagedTable === undefined) {
            stagedTable = new Map<string, string | null>()
            overlay.set(pstateName, stagedTable)
          }
          stagedTable.set(key, null)

          let dirty = dirtyKeysByPState.get(pstateName)
          if (dirty === undefined) {
            dirty = new Set<string>()
            dirtyKeysByPState.set(pstateName, dirty)
          }
          dirty.add(key)
        }

        // Execute transformations in validated topological order.
        for (const transformationId of module.graph.topologicalOrder) {
          const transformation = module.transformationsById.get(transformationId)
          if (transformation === undefined) continue

          const hasInputRecords = transformation.inputDepots.some((depot) =>
            touchedDepots.has(depot.name),
          )
          const hasDirtyInputs = transformation.inputPStates.some((pstate) => {
            const dirty = dirtyKeysByPState.get(pstate.name)
            return dirty !== undefined && dirty.size > 0
          })

          if (!hasInputRecords && !hasDirtyInputs) continue

          const readablePStates = new Set<string>([
            ...transformation.inputPStates.map((pstate) => pstate.name),
            ...transformation.outputPStates.map((pstate) => pstate.name),
          ])
          const writablePStates = new Set<string>(
            transformation.outputPStates.map((pstate) => pstate.name),
          )

          const ctx: TransformationContext = {
            isRebuilding: input.isRebuilding,
            records: <Name extends string, A, E>(depot: Depot<Name, A, E>) => {
              const bucket = recordsByDepot.get(depot.name) ?? []
              // Records were decoded by this exact depot's schema in the loop above.
              return bucket as readonly DepotRecord<A>[]
            },
            changedKeys: <Name extends string, K extends string, V, VE>(
              pstate: PState<Name, K, V, VE>,
            ) => {
              const rawSet = dirtyKeysByPState.get(pstate.name)
              if (rawSet === undefined) return new Set<K>()
              const typed = new Set<K>()
              for (const rawKey of rawSet) {
                typed.add(decodePStateKey(pstate, rawKey))
              }
              return typed
            },
            read: (pstate, key) =>
              Effect.gen(function* () {
                if (!readablePStates.has(pstate.name)) {
                  return yield* Effect.fail(
                    new OwnershipViolationError({
                      transformationId,
                      pstateName: pstate.name,
                      operation: "read",
                    }),
                  )
                }
                const rawJson = yield* readRawEntry(pstate.name, key)
                if (rawJson === undefined) return Option.none()
                return Option.some(decodePStateValue(pstate, rawJson))
              }),
            readAll: <Name extends string, K extends string, V, VE>(
              pstate: PState<Name, K, V, VE>,
            ) =>
              Effect.gen(function* () {
                if (!readablePStates.has(pstate.name)) {
                  return yield* Effect.fail(
                    new OwnershipViolationError({
                      transformationId,
                      pstateName: pstate.name,
                      operation: "read",
                    }),
                  )
                }
                const rawEntries = yield* readRawEntries(pstate.name)
                const decoded = new Map<K, V>()
                for (const [rawKey, rawValue] of rawEntries) {
                  decoded.set(decodePStateKey(pstate, rawKey), decodePStateValue(pstate, rawValue))
                }
                return decoded
              }),
            write: (pstate, key, value) =>
              Effect.suspend((): Effect.Effect<void, OwnershipViolationError | CodecError> => {
                if (!writablePStates.has(pstate.name)) {
                  return Effect.fail(
                    new OwnershipViolationError({
                      transformationId,
                      pstateName: pstate.name,
                      operation: "write",
                    }),
                  )
                }
                try {
                  const encoded = encodePStateValue(pstate, value)
                  writeRawEntry(pstate.name, key, encoded)
                  return Effect.void
                } catch (cause) {
                  if (cause instanceof CodecError) return Effect.fail(cause)
                  return Effect.fail(
                    new CodecError({
                      target: `pstate:${pstate.name}`,
                      message: cause instanceof Error ? cause.message : String(cause),
                    }),
                  )
                }
              }),
            remove: (pstate, key) =>
              Effect.suspend(() => {
                if (!writablePStates.has(pstate.name)) {
                  return Effect.fail(
                    new OwnershipViolationError({
                      transformationId,
                      pstateName: pstate.name,
                      operation: "remove",
                    }),
                  )
                }
                deleteRawEntry(pstate.name, key)
                return Effect.void
              }),
            transform: (pstate, key, path, fn) =>
              Effect.gen(function* () {
                const current = yield* ctx.read(pstate, key)
                if (Option.isNone(current)) return false
                const next = path.transform(current.value, fn)
                yield* ctx.write(pstate, key, next)
                return true
              }),
            emitTrigger: (trigger, triggerOptions) =>
              Effect.suspend(() => {
                // Formal invariant: versioned rebuilds NEVER emit reactive triggers!
                if (input.isRebuilding) return Effect.void
                if (stagedOutboxKeys.has(triggerOptions.idempotencyKey)) return Effect.void
                try {
                  const encoded = Schema.encodeSync(trigger.payloadSchema)(triggerOptions.payload)
                  stagedOutboxKeys.add(triggerOptions.idempotencyKey)
                  stagedOutbox.push({
                    idempotencyKey: triggerOptions.idempotencyKey,
                    triggerName: trigger.name,
                    sourceOffset: triggerOptions.sourceOffset,
                    payloadJson: canonicalJson(encoded),
                  })
                  return Effect.void
                } catch (cause) {
                  return Effect.fail(
                    new CodecError({
                      target: `trigger:${trigger.name}`,
                      message: cause instanceof Error ? cause.message : String(cause),
                    }),
                  )
                }
              }),
          }

          yield* transformation.run(ctx)
        }

        const mutations: PStateMutation[] = []
        for (const [pstateName, table] of overlay) {
          for (const [key, valueJson] of table) {
            if (valueJson === null) {
              mutations.push({ kind: "delete", pstateName, key })
            } else {
              mutations.push({ kind: "put", pstateName, key, valueJson })
            }
          }
        }

        return { mutations, stagedOutbox, overlay }
      })

    const processMicrobatchUnlocked = (maxBatchSize: number) =>
      Effect.gen(function* () {
        const expectedOffset = yield* storage.getCommittedOffset()
        const rawRecords = yield* storage.readDepotRange(expectedOffset, maxBatchSize)
        if (rawRecords.length === 0) {
          return {
            processed: 0,
            fromOffset: expectedOffset,
            toOffset: expectedOffset,
            committedMutations: 0,
            stagedOutboxIntents: 0,
          } satisfies MicrobatchResult
        }

        const lastRecord = rawRecords[rawRecords.length - 1]
        const nextOffset = lastRecord !== undefined ? lastRecord.offset : expectedOffset

        // Capture previous raw values for active reactive subscriptions BEFORE commit.
        const previousForSubs = new Map<KeySubscription, string | undefined>()
        for (const sub of subscriptions) {
          previousForSubs.set(sub, yield* storage.readPStateEntry(sub.pstateName, sub.key))
        }

        const { mutations, stagedOutbox, overlay } = yield* runBatchAgainstOverlay({
          rawRecords,
          baseReadEntry: storage.readPStateEntry,
          baseReadEntries: storage.readPStateEntries,
          isRebuilding: false,
        })

        // Single atomic commit of PStates + checkpoint offset + trigger outbox.
        yield* storage.commitMicrobatch({
          expectedOffset,
          nextOffset,
          mutations,
          outboxIntents: stagedOutbox,
        })

        // Only after commit succeeds: notify reactive PState proxies & ack waiters.
        for (const sub of subscriptions) {
          const stagedTable = overlay.get(sub.pstateName)
          if (stagedTable !== undefined && stagedTable.has(sub.key)) {
            const rawNext = stagedTable.get(sub.key)
            const nextJson = rawNext === null ? undefined : rawNext
            const prevJson = previousForSubs.get(sub)
            if (prevJson !== nextJson) {
              sub.onRawChange(nextOffset, prevJson, nextJson)
            }
          }
        }

        yield* notifyAckWaiters(nextOffset)

        return {
          processed: rawRecords.length,
          fromOffset: expectedOffset,
          toOffset: nextOffset,
          committedMutations: mutations.length,
          stagedOutboxIntents: stagedOutbox.length,
        } satisfies MicrobatchResult
      })

    const processMicrobatch: RamaRuntime["processMicrobatch"] = (
      maxBatchSize = defaultBatchSize,
    ) => microbatchGate.withPermits(1)(processMicrobatchUnlocked(maxBatchSize))

    const drainUnlocked = (maxBatchSize: number) =>
      Effect.gen(function* () {
        let batches = 0
        let totalRecords = 0
        let committedOffset = yield* storage.getCommittedOffset()
        while (true) {
          const result = yield* processMicrobatchUnlocked(maxBatchSize)
          committedOffset = result.toOffset
          if (result.processed === 0) break
          batches += 1
          totalRecords += result.processed
        }
        return { batches, totalRecords, committedOffset }
      })

    const drain: RamaRuntime["drain"] = (maxBatchSize = defaultBatchSize) =>
      microbatchGate.withPermits(1)(drainUnlocked(maxBatchSize))

    const waitForOffset: RamaRuntime["waitForOffset"] = (minOffset) =>
      Effect.gen(function* () {
        const current = yield* storage.getCommittedOffset()
        if (current >= minOffset) return current
        const deferred = yield* Deferred.make<number>()
        const waiter: AckWaiter = { offset: minOffset, deferred }
        ackWaiters.add(waiter)
        // Drive microbatches until caught up so single-node callers never stall.
        yield* drain(defaultBatchSize)
        const afterDrain = yield* storage.getCommittedOffset()
        if (afterDrain >= minOffset) {
          ackWaiters.delete(waiter)
          return afterDrain
        }
        return yield* Deferred.await(deferred)
      })

    const append: RamaRuntime["append"] = (depot, payload, appendOptions) =>
      Effect.gen(function* () {
        let payloadJson: string
        try {
          payloadJson = depot.encodeJson(payload)
        } catch (cause) {
          if (cause instanceof CodecError) return yield* Effect.fail(cause)
          return yield* Effect.fail(
            new CodecError({
              target: `depot:${depot.name}`,
              message: cause instanceof Error ? cause.message : String(cause),
            }),
          )
        }

        const appendedAtMs = appendOptions.timestampMs ?? (yield* Clock.currentTimeMillis)
        const result = yield* storage.appendDepotRecord({
          depot: depot.name,
          commandId: appendOptions.commandId,
          payloadJson,
          appendedAtMs,
        })

        const ackLevel: AckLevel = appendOptions.ackLevel ?? "ack"
        if (ackLevel === "ack") {
          yield* waitForOffset(result.offset)
        }

        return result
      })

    const readCommittedEntry = <Name extends string, K extends string, V, VE>(
      pstate: PState<Name, K, V, VE>,
      key: K,
    ): Effect.Effect<Option.Option<V>, StorageFaultError | CodecError> =>
      Effect.gen(function* () {
        const raw = yield* storage.readPStateEntry(pstate.name, key)
        if (raw === undefined) return Option.none()
        try {
          return Option.some(decodePStateValue(pstate, raw))
        } catch (cause) {
          if (cause instanceof CodecError) return yield* Effect.fail(cause)
          return yield* Effect.fail(
            new CodecError({
              target: `pstate:${pstate.name}`,
              message: cause instanceof Error ? cause.message : String(cause),
            }),
          )
        }
      })

    const readCommittedAll = <Name extends string, K extends string, V, VE>(
      pstate: PState<Name, K, V, VE>,
    ): Effect.Effect<ReadonlyMap<K, V>, StorageFaultError | CodecError> =>
      Effect.gen(function* () {
        const rawEntries = yield* storage.readPStateEntries(pstate.name)
        const result = new Map<K, V>()
        for (const [rawKey, rawValue] of rawEntries) {
          try {
            result.set(decodePStateKey(pstate, rawKey), decodePStateValue(pstate, rawValue))
          } catch (cause) {
            if (cause instanceof CodecError) return yield* Effect.fail(cause)
            return yield* Effect.fail(
              new CodecError({
                target: `pstate:${pstate.name}`,
                message: cause instanceof Error ? cause.message : String(cause),
              }),
            )
          }
        }
        return result
      })

    const read: RamaRuntime["read"] = (pstate, key, readOptions) =>
      Effect.gen(function* () {
        if (readOptions?.minOffset !== undefined) {
          yield* waitForOffset(readOptions.minOffset)
        }
        return yield* readCommittedEntry(pstate, key)
      })

    const readAll: RamaRuntime["readAll"] = (pstate, readOptions) =>
      Effect.gen(function* () {
        if (readOptions?.minOffset !== undefined) {
          yield* waitForOffset(readOptions.minOffset)
        }
        return yield* readCommittedAll(pstate)
      })

    const select: RamaRuntime["select"] = (pstate, key, path, readOptions) =>
      Effect.gen(function* () {
        const entry = yield* read(pstate, key, readOptions)
        if (Option.isNone(entry)) return []
        return path.select(entry.value)
      })

    const subscribe: RamaRuntime["subscribe"] = <Name extends string, K extends string, V, VE>(
      pstate: PState<Name, K, V, VE>,
      key: K,
      listener: (change: {
        readonly offset: number
        readonly previous: Option.Option<V>
        readonly current: Option.Option<V>
      }) => void,
    ) =>
      Effect.gen(function* () {
        let latest = yield* readCommittedEntry(pstate, key)
        const sub: KeySubscription = {
          pstateName: pstate.name,
          key,
          onRawChange: (offset, prevJson, nextJson) => {
            const previous =
              prevJson === undefined ? Option.none<V>() : Option.some(decodePStateValue(pstate, prevJson))
            const current =
              nextJson === undefined ? Option.none<V>() : Option.some(decodePStateValue(pstate, nextJson))
            latest = current
            listener({ offset, previous, current })
          },
        }
        subscriptions.add(sub)
        return {
          deref: () => latest,
          unsubscribe: () => {
            subscriptions.delete(sub)
          },
        } satisfies ReactiveProxy<V>
      })

    /**
     * Guarded Command execution matching SingleNodeRama.tla's `GuardedVouch`:
     * Serializes under `commandGate`, catches up to latest depot offset BEFORE
     * reading derived PStates, executes the guard check + append, and drains
     * any emitted events before releasing the gate (zero TOCTOU races!).
     */
    const runGuardedCommand: RamaRuntime["runGuardedCommand"] = (command, input, cmdOptions) =>
      commandGate.withPermits(1)(
        Effect.gen(function* () {
          const allowedDepots = new Set(command.emitDepots.map((depot) => depot.name))
          // Formal invariant: catch up to Len(depot) before evaluating derived-state guards.
          yield* drain(defaultBatchSize)
          const nowMs = cmdOptions?.nowMs ?? (yield* Clock.currentTimeMillis)
          let emittedAny = false

          const output = yield* command.run({
            input,
            nowMs,
            read: readCommittedEntry,
            readAll: readCommittedAll,
            emit: (depot, payload, commandId) =>
              Effect.gen(function* () {
                if (!allowedDepots.has(depot.name)) {
                  return yield* Effect.fail(
                    new StorageFaultError({
                      operation: `guardedCommand:${command.name}`,
                      message: `Guarded command "${command.name}" is not declared to emit to depot "${depot.name}"`,
                    }),
                  )
                }
                const payloadJson = depot.encodeJson(payload)
                const appended = yield* storage.appendDepotRecord({
                  depot: depot.name,
                  commandId,
                  payloadJson,
                  appendedAtMs: nowMs,
                })
                emittedAny = true
                return appended
              }),
          })

          if (emittedAny) {
            yield* drain(defaultBatchSize)
          }
          return output
        }),
      )

    const processTriggers: RamaRuntime["processTriggers"] = () =>
      Effect.gen(function* () {
        const pending = yield* storage.listPendingOutboxIntents()
        let attempted = 0
        let completed = 0
        let failedTransient = 0
        let failedPermanent = 0

        for (const intent of pending) {
          const trigger = module.triggersByName.get(intent.triggerName)
          if (trigger === undefined) {
            yield* storage.markOutboxFailed(
              intent.idempotencyKey,
              `Unknown trigger "${intent.triggerName}"`,
              true,
            )
            failedPermanent += 1
            continue
          }

          attempted += 1
          const exit = yield* Effect.exit(
            trigger.runRaw({
              intent,
              readPState: readCommittedEntry,
              emit: (depot, payload, commandId) =>
                Effect.gen(function* () {
                  const nowMs = yield* Clock.currentTimeMillis
                  const payloadJson = depot.encodeJson(payload)
                  return yield* storage.appendDepotRecord({
                    depot: depot.name,
                    commandId,
                    payloadJson,
                    appendedAtMs: nowMs,
                  })
                }),
            }),
          )

          if (exit._tag === "Success") {
            yield* storage.markOutboxCompleted(intent.idempotencyKey)
            completed += 1
          } else {
            const failure = exit.cause
            const message = Cause.pretty(failure)
            let permanent = intent.attempts + 1 >= trigger.maxRetries
            const typedError = Cause.findErrorOption(failure)
            if (Option.isSome(typedError)) {
              const err = typedError.value
              if (
                typeof err === "object" &&
                err !== null &&
                "permanent" in err &&
                typeof err.permanent === "boolean"
              ) {
                permanent = err.permanent || permanent
              }
            }
            yield* storage.markOutboxFailed(intent.idempotencyKey, message, permanent)
            if (permanent) failedPermanent += 1
            else failedTransient += 1
          }
        }

        return {
          attempted,
          completed,
          failedTransient,
          failedPermanent,
        } satisfies TriggerSweepResult
      })

    const rebuild: RamaRuntime["rebuild"] = (batchSize = defaultBatchSize) =>
      microbatchGate.withPermits(1)(
        Effect.gen(function* () {
          const previous = yield* storage.readCommittedSnapshot()
          const targetOffset = previous.committedOffset
          const rebuiltPStates = new Map<string, Map<string, string>>()

          let cursor = 0
          while (cursor < targetOffset) {
            const limit = Math.min(batchSize, targetOffset - cursor)
            const chunk = yield* storage.readDepotRange(cursor, limit)
            if (chunk.length === 0) break

            const { mutations } = yield* runBatchAgainstOverlay({
              rawRecords: chunk,
              baseReadEntry: (pstateName, key) =>
                Effect.sync(() => rebuiltPStates.get(pstateName)?.get(key)),
              baseReadEntries: (pstateName) =>
                Effect.sync(() => new Map(rebuiltPStates.get(pstateName) ?? [])),
              isRebuilding: true,
            })

            for (const mutation of mutations) {
              let table = rebuiltPStates.get(mutation.pstateName)
              if (table === undefined) {
                table = new Map<string, string>()
                rebuiltPStates.set(mutation.pstateName, table)
              }
              if (mutation.kind === "put") {
                table.set(mutation.key, mutation.valueJson)
              } else {
                table.delete(mutation.key)
              }
            }

            const last = chunk[chunk.length - 1]
            cursor = last !== undefined ? last.offset : targetOffset
          }

          const matchesPreviousSnapshot = snapshotsEqual(previous.pstates, rebuiltPStates)
          const generation = yield* storage.commitRebuild({
            targetOffset,
            pstates: rebuiltPStates,
          })

          return {
            targetOffset,
            generation,
            matchesPreviousSnapshot,
          } satisfies RebuildResult
        }),
      )

    return {
      module,
      storage,
      append,
      processMicrobatch,
      drain,
      processTriggers,
      runGuardedCommand,
      read,
      readAll,
      select,
      subscribe,
      waitForOffset,
      rebuild,
      snapshot: () => storage.readCommittedSnapshot(),
    }
  })
}
