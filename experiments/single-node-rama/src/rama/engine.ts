import {
  Cause,
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Metric,
  Option,
  PubSub,
  Schedule,
  type Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
  Tracer,
} from "effect"
import type { WorkflowEngine } from "effect/workflow"

import {
  type AckLevel,
  type Depot,
  type DepotRecord,
  type DepotRef,
  type DepotValue,
  type TraceContext,
} from "./depot.js"
import {
  CodecError,
  CommandIdConflictError,
  CommandRejectedError,
  type DepotOffset,
  type Generation,
  GraphValidationError,
  OffsetOutOfRangeError,
  OwnershipViolationError,
  type StageError,
  StorageFaultError,
  UnknownDepotError,
  asDepotOffset,
} from "./errors.js"
import {
  type ModuleManifest,
  type StageKind,
  type ValidatedTopologyGraph,
  buildModuleManifest,
  validateTopologyGraph,
} from "./graph.js"
import {
  type KeyValuePState,
  type PStateRef,
  type PathNavigator,
  type SubindexPath,
  type SubindexedPState,
  type TablePState,
  decodePStateKey,
  decodePStateValue,
  encodePStateValue,
} from "./pstate.js"
import {
  type CommittedSnapshot,
  type OutboxWorkflowInput,
  type PStateMutation,
  type PoisonRecord,
  RamaStorage,
  type RamaStorageService,
  type RawDepotRecord,
  type RawTableRow,
  SUBKEY_SEPARATOR,
  type TableQueryOptions,
  type TableRowColumns,
} from "./storage.js"
import type { WorkflowTaskDefinition, WorkflowTaskRef } from "./workflow-task.js"

// ─── OTEL Metrics & W3C Traceparent Helpers ───────────────────────────────────

export const RamaMetrics = {
  depotLag: Metric.gauge("rama_depot_lag"),
  microbatchDurationMs: Metric.histogram("rama_microbatch_duration_ms", {
    boundaries: [1, 5, 10, 25, 50, 100, 250, 500, 1000],
  }),
  mutationsTotal: Metric.counter("rama_pstate_mutations_total"),
  poisonRecordsTotal: Metric.counter("rama_poison_records_total"),
} as const

function formatTraceParent(span: Tracer.AnySpan): string {
  const flags = span.sampled ? "01" : "00"
  return `00-${span.traceId}-${span.spanId}-${flags}`
}

function parseTraceParent(raw: string | null): TraceContext | null {
  if (raw === null) return null
  const parts = raw.split("-")
  if (parts.length !== 4) return null
  const traceId = parts[1]
  const spanId = parts[2]
  const flags = parts[3]
  if (traceId === undefined || spanId === undefined || flags === undefined) return null
  return { traceId, spanId, sampled: flags === "01" }
}

const currentTraceParent = (): Effect.Effect<string | null> =>
  Effect.currentSpan.pipe(
    Effect.map(formatTraceParent),
    Effect.catch(() => Effect.succeed(null)),
  )

// ─── Typed Stage, Topology, Command, Query & Slice DSL ───────────────────────

export type MergedDepotRecord<D extends DepotRef> =
  D extends Depot<infer Name, infer A, unknown>
    ? { readonly depot: Name; readonly record: DepotRecord<A> }
    : never

/**
 * Compile-time capability-scoped context passed to each microbatch stage.
 * Stages can ONLY read/write PStates, consume Depots, and enqueue Workflows they explicitly declared.
 * Purity: stages return `Effect<void, StageError, never>` — no Clock, Random, or HttpClient access,
 * and `isRebuilding` is hidden inside the engine so stages cannot diverge on replay.
 */
export interface StageContext<
  InDepots extends DepotRef = DepotRef,
  InPStates extends PStateRef = PStateRef,
  OutPStates extends PStateRef = PStateRef,
  Workflows extends WorkflowTaskRef = WorkflowTaskRef,
> {
  /** Inclusive highest depot offset in the current microbatch (always > 0 during live microbatches). */
  readonly batchToOffset: DepotOffset

  /** Records from a single declared input depot in strict ascending offset order. */
  readonly records: <D extends InDepots & Depot<any, any, any>>(
    depot: D,
  ) => readonly DepotRecord<DepotValue<D>>[]

  /**
   * Merges records across multiple declared input depots in strict global causal offset order.
   * Eliminates batch-size-dependent sequential depot processing bugs.
   */
  readonly recordsInOrder: <const Ds extends readonly (InDepots & Depot<any, any, any>)[]>(
    depots: Ds,
  ) => readonly MergedDepotRecord<Ds[number]>[]

  /** Keys whose canonical value ACTUALLY changed earlier in this microbatch (no-op writes excluded). */
  readonly deltaKeys: <
    P extends (InPStates | OutPStates) &
      (KeyValuePState<any, any, any, any> | SubindexedPState<any, any, any, any, any> | TablePState<any, any, any, any, any>),
  >(
    pstate: P,
  ) => ReadonlySet<
    P extends KeyValuePState<string, infer K, unknown, unknown>
      ? K
      : P extends SubindexedPState<string, infer PK, string, unknown, unknown>
        ? PK
        : P extends TablePState<string, infer K, unknown, unknown, any>
          ? K
          : string
  >

  // ── KV PState Operations ──

  readonly read: <Name extends string, K extends string, V, VE>(
    pstate: (InPStates | OutPStates) & KeyValuePState<Name, K, V, VE>,
    key: K,
  ) => Effect.Effect<Option.Option<V>, StageError>

  readonly readAll: <Name extends string, K extends string, V, VE>(
    pstate: (InPStates | OutPStates) & KeyValuePState<Name, K, V, VE>,
  ) => Effect.Effect<ReadonlyMap<K, V>, StageError>

  readonly write: <Name extends string, K extends string, V, VE>(
    pstate: OutPStates & KeyValuePState<Name, K, V, VE>,
    key: K,
    value: V,
  ) => Effect.Effect<boolean, StageError>

  readonly remove: <Name extends string, K extends string, V, VE>(
    pstate: OutPStates & KeyValuePState<Name, K, V, VE>,
    key: K,
  ) => Effect.Effect<boolean, StageError>

  readonly transform: <Name extends string, K extends string, V, VE, Focus>(
    pstate: OutPStates & KeyValuePState<Name, K, V, VE>,
    key: K,
    path: PathNavigator<V, Focus>,
    fn: (focus: Focus) => Focus,
  ) => Effect.Effect<boolean, StageError>

  // ── Subindexed B-Tree PState Operations (O(log N) per subkey, O(partition) range scan) ──

  readonly readSubkey: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: (InPStates | OutPStates) & SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
    subKey: SK,
  ) => Effect.Effect<Option.Option<V>, StageError>

  readonly readPartition: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: (InPStates | OutPStates) & SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
  ) => Effect.Effect<ReadonlyMap<SK, V>, StageError>

  readonly readAllPartitions: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: (InPStates | OutPStates) & SubindexedPState<Name, PK, SK, V, VE>,
  ) => Effect.Effect<ReadonlyMap<PK, ReadonlyMap<SK, V>>, StageError>

  readonly writeSubkey: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: OutPStates & SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
    subKey: SK,
    value: V,
  ) => Effect.Effect<boolean, StageError>

  readonly removeSubkey: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: OutPStates & SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
    subKey: SK,
  ) => Effect.Effect<boolean, StageError>

  readonly transformSubindex: <
    Name extends string,
    PK extends string,
    SK extends string,
    V,
    VE,
    Focus,
  >(
    pstate: OutPStates & SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
    path: SubindexPath<SK, V, Focus>,
    fn: (focus: Focus) => Focus,
  ) => Effect.Effect<number, StageError>

  // ── Structured SQL Table PState Operations ──

  readonly readTableRow: <
    Name extends string,
    K extends string,
    Row,
    RowE,
    Cols extends Readonly<Record<string, string | number | null>>,
  >(
    pstate: (InPStates | OutPStates) & TablePState<Name, K, Row, RowE, Cols>,
    rowKey: K,
  ) => Effect.Effect<Option.Option<Row>, StageError>

  readonly queryTable: <
    Name extends string,
    K extends string,
    Row,
    RowE,
    Cols extends Readonly<Record<string, string | number | null>>,
  >(
    pstate: (InPStates | OutPStates) & TablePState<Name, K, Row, RowE, Cols>,
    options?: TableQueryOptions,
  ) => Effect.Effect<readonly Row[], StageError>

  readonly upsertTableRow: <
    Name extends string,
    K extends string,
    Row,
    RowE,
    Cols extends Readonly<Record<string, string | number | null>>,
  >(
    pstate: OutPStates & TablePState<Name, K, Row, RowE, Cols>,
    rowKey: K,
    row: Row,
  ) => Effect.Effect<boolean, StageError>

  readonly deleteTableRow: <
    Name extends string,
    K extends string,
    Row,
    RowE,
    Cols extends Readonly<Record<string, string | number | null>>,
  >(
    pstate: OutPStates & TablePState<Name, K, Row, RowE, Cols>,
    rowKey: K,
  ) => Effect.Effect<boolean, StageError>

  // ── Transactional Workflow Outbox ──

  /**
   * Stages a durable Effect Workflow intent atomically with this microbatch commit.
   * Automatically suppressed during generation rebuilds (engine-enforced invariant).
   */
  readonly enqueueWorkflow: <
    Name extends string,
    PayloadSchema extends import("effect/workflow").Workflow.AnyStructSchema & {
      readonly EncodingServices: never
    },
    Success extends import("effect").Schema.Top & { readonly DecodingServices: never },
    Error extends import("effect").Schema.Top & { readonly DecodingServices: never },
  >(
    task: Workflows & WorkflowTaskDefinition<Name, PayloadSchema, Success, Error>,
    options: {
      readonly idempotencyKey: string
      readonly payload: PayloadSchema["Type"]
    },
  ) => Effect.Effect<void, OwnershipViolationError | CodecError>
}

export interface StageDefinition {
  readonly _tag: "Stage"
  readonly id: string
  readonly kind: StageKind
  readonly version: string
  readonly description?: string
  readonly inputDepots: readonly DepotRef[]
  readonly inputPStates: readonly PStateRef[]
  readonly outputPStates: readonly PStateRef[]
  readonly workflows: readonly WorkflowTaskRef[]
  readonly run: (ctx: StageContext<any, any, any, any>) => Effect.Effect<void, StageError>
}

export function defineStage<
  const InDepots extends readonly DepotRef[],
  const InPStates extends readonly PStateRef[],
  const OutPStates extends readonly PStateRef[],
  const Workflows extends readonly WorkflowTaskRef[] = readonly [],
>(definition: {
  readonly id: string
  readonly kind: StageKind
  readonly version?: string
  readonly description?: string
  readonly inputDepots: InDepots
  readonly inputPStates: InPStates
  readonly outputPStates: OutPStates
  readonly workflows?: Workflows
  readonly run: (
    ctx: StageContext<
      InDepots[number],
      InPStates[number],
      OutPStates[number],
      Workflows[number]
    >,
  ) => Effect.Effect<void, StageError>
}): StageDefinition {
  return {
    _tag: "Stage",
    id: definition.id,
    kind: definition.kind,
    version: definition.version ?? "1",
    ...(definition.description !== undefined ? { description: definition.description } : {}),
    inputDepots: definition.inputDepots,
    inputPStates: definition.inputPStates,
    outputPStates: definition.outputPStates,
    workflows: definition.workflows ?? [],
    run: definition.run as (ctx: StageContext<any, any, any, any>) => Effect.Effect<void, StageError>,
  }
}

export interface MicrobatchTopologyDefinition {
  readonly _tag: "MicrobatchTopology"
  readonly name: string
  readonly stages: readonly StageDefinition[]
  readonly description?: string
}

export function defineMicrobatchTopology(
  definition: Omit<MicrobatchTopologyDefinition, "_tag">,
): MicrobatchTopologyDefinition {
  return {
    _tag: "MicrobatchTopology",
    ...definition,
  }
}

// ─── Guarded Commands & Query Topologies ──────────────────────────────────────

export interface GuardedCommandContext<
  Input,
  ReadPStates extends PStateRef = PStateRef,
  EmitDepots extends DepotRef = DepotRef,
> {
  readonly input: Input
  readonly now: DateTime.Utc
  readonly read: <Name extends string, K extends string, V, VE>(
    pstate: ReadPStates & KeyValuePState<Name, K, V, VE>,
    key: K,
  ) => Effect.Effect<Option.Option<V>, OwnershipViolationError | StorageFaultError | CodecError>
  readonly readPartition: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: ReadPStates & SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
  ) => Effect.Effect<ReadonlyMap<SK, V>, OwnershipViolationError | StorageFaultError | CodecError>
  readonly emit: <D extends EmitDepots & Depot<any, any, any>>(
    depot: D,
    payload: NoInfer<DepotValue<D>>,
    commandId: string,
  ) => Effect.Effect<
    { readonly offset: DepotOffset; readonly deduplicated: boolean },
    OwnershipViolationError | CommandIdConflictError | StorageFaultError | CodecError
  >
}

export interface GuardedCommandRef {
  readonly _tag: "GuardedCommand"
  readonly name: string
  readonly description?: string
  readonly readPStates: readonly PStateRef[]
  readonly emitDepots: readonly DepotRef[]
}

export interface GuardedCommandDefinition<
  Name extends string,
  Input,
  Output,
  ReadPStates extends PStateRef = PStateRef,
  EmitDepots extends DepotRef = DepotRef,
> extends GuardedCommandRef {
  readonly name: Name
  /**
   * Optional idempotency key extractor so retries of an already-committed guarded command
   * deduplicate cleanly BEFORE re-running stateful guards (fixing `nowMs` retry conflicts!).
   */
  readonly idempotencyKey?: (input: Input) => string
  readonly run: (
    ctx: GuardedCommandContext<Input, ReadPStates, EmitDepots>,
  ) => Effect.Effect<
    Output,
    | CommandRejectedError
    | OwnershipViolationError
    | CommandIdConflictError
    | StorageFaultError
    | CodecError
  >
}

export function defineGuardedCommand<
  Name extends string,
  Input,
  Output,
  const ReadPStates extends readonly PStateRef[],
  const EmitDepots extends readonly DepotRef[],
>(options: {
  readonly name: Name
  readonly description?: string
  readonly readPStates: ReadPStates
  readonly emitDepots: EmitDepots
  readonly idempotencyKey?: (input: Input) => string
  readonly run: (
    ctx: GuardedCommandContext<Input, ReadPStates[number], EmitDepots[number]>,
  ) => Effect.Effect<
    Output,
    | CommandRejectedError
    | OwnershipViolationError
    | CommandIdConflictError
    | StorageFaultError
    | CodecError
  >
}): GuardedCommandDefinition<Name, Input, Output, ReadPStates[number], EmitDepots[number]> {
  return {
    _tag: "GuardedCommand",
    name: options.name,
    ...(options.description !== undefined ? { description: options.description } : {}),
    readPStates: options.readPStates,
    emitDepots: options.emitDepots,
    ...(options.idempotencyKey !== undefined ? { idempotencyKey: options.idempotencyKey } : {}),
    run: options.run,
  }
}

export interface QueryTopologyContext<Input, ReadPStates extends PStateRef = PStateRef> {
  readonly input: Input
  readonly snapshotGeneration: Generation
  readonly read: <Name extends string, K extends string, V, VE>(
    pstate: ReadPStates & KeyValuePState<Name, K, V, VE>,
    key: K,
  ) => Effect.Effect<Option.Option<V>, OwnershipViolationError | StorageFaultError | CodecError>
  readonly readPartition: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: ReadPStates & SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
  ) => Effect.Effect<ReadonlyMap<SK, V>, OwnershipViolationError | StorageFaultError | CodecError>
  readonly readAll: <Name extends string, K extends string, V, VE>(
    pstate: ReadPStates & KeyValuePState<Name, K, V, VE>,
  ) => Effect.Effect<ReadonlyMap<K, V>, OwnershipViolationError | StorageFaultError | CodecError>
  readonly queryTable: <
    Name extends string,
    K extends string,
    Row,
    RowE,
    Cols extends Readonly<Record<string, string | number | null>>,
  >(
    pstate: ReadPStates & TablePState<Name, K, Row, RowE, Cols>,
    options?: TableQueryOptions,
  ) => Effect.Effect<readonly Row[], OwnershipViolationError | StorageFaultError | CodecError>
}

export interface QueryTopologyRef {
  readonly _tag: "QueryTopology"
  readonly name: string
  readonly description?: string
  readonly readPStates: readonly PStateRef[]
}

export interface QueryTopologyDefinition<
  Name extends string,
  Input,
  Output,
  ReadPStates extends PStateRef = PStateRef,
> extends QueryTopologyRef {
  readonly name: Name
  readonly run: (
    ctx: QueryTopologyContext<Input, ReadPStates>,
  ) => Effect.Effect<Output, OwnershipViolationError | StorageFaultError | CodecError>
}

export function defineQueryTopology<
  Name extends string,
  Input,
  Output,
  const ReadPStates extends readonly PStateRef[],
>(options: {
  readonly name: Name
  readonly description?: string
  readonly readPStates: ReadPStates
  readonly run: (
    ctx: QueryTopologyContext<Input, ReadPStates[number]>,
  ) => Effect.Effect<Output, OwnershipViolationError | StorageFaultError | CodecError>
}): QueryTopologyDefinition<Name, Input, Output, ReadPStates[number]> {
  return {
    _tag: "QueryTopology",
    name: options.name,
    ...(options.description !== undefined ? { description: options.description } : {}),
    readPStates: options.readPStates,
    run: options.run,
  }
}

// ─── Composable Vertical Slices & Module Assembly ─────────────────────────────

export interface RamaSlice {
  readonly name: string
  readonly depots?: readonly DepotRef[]
  readonly pstates?: readonly PStateRef[]
  readonly stages?: readonly StageDefinition[]
  readonly workflowTasks?: readonly WorkflowTaskRef[]
  readonly guardedCommands?: readonly GuardedCommandRef[]
  readonly queryTopologies?: readonly QueryTopologyRef[]
}

export function defineSlice(slice: RamaSlice): RamaSlice {
  return slice
}

export interface RamaModuleDefinition {
  readonly name: string
  readonly depots: readonly DepotRef[]
  readonly pstates: readonly PStateRef[]
  readonly topology: MicrobatchTopologyDefinition
  readonly workflowTasks?: readonly WorkflowTaskRef[]
  readonly guardedCommands?: readonly GuardedCommandRef[]
  readonly queryTopologies?: readonly QueryTopologyRef[]
}

export interface ValidatedRamaModule {
  readonly definition: RamaModuleDefinition
  readonly graph: ValidatedTopologyGraph
  readonly depotsByName: ReadonlyMap<string, DepotRef>
  readonly pstatesByName: ReadonlyMap<string, PStateRef>
  readonly stagesById: ReadonlyMap<string, StageDefinition>
  readonly workflowTasksByName: ReadonlyMap<string, WorkflowTaskRef>
  readonly guardedCommandsByName: ReadonlyMap<string, GuardedCommandRef>
  readonly queryTopologiesByName: ReadonlyMap<string, QueryTopologyRef>
  readonly describe: () => ModuleManifest
}

export function defineRamaModule(
  definition: RamaModuleDefinition,
): Effect.Effect<ValidatedRamaModule, GraphValidationError> {
  const workflowTasks = definition.workflowTasks ?? []
  const guardedCommands = definition.guardedCommands ?? []
  const queryTopologies = definition.queryTopologies ?? []

  return validateTopologyGraph({
    depotNames: definition.depots.map((d) => d.name),
    pstateNames: definition.pstates.map((p) => p.name),
    stages: definition.topology.stages.map((s) => ({
      id: s.id,
      kind: s.kind,
      version: s.version,
      inputDepots: s.inputDepots.map((d) => d.name),
      inputPStates: s.inputPStates.map((p) => p.name),
      outputPStates: s.outputPStates.map((p) => p.name),
      workflows: s.workflows.map((wf) => wf.name),
    })),
    workflowTasks: workflowTasks.map((wf) => ({
      name: wf.name,
      readPStates: wf.readPStates.map((p) => p.name),
      emitDepots: wf.emitDepots.map((d) => d.name),
    })),
    guardedCommands: guardedCommands.map((cmd) => ({
      name: cmd.name,
      readPStates: cmd.readPStates.map((p) => p.name),
      emitDepots: cmd.emitDepots.map((d) => d.name),
    })),
    queryTopologies: queryTopologies.map((q) => ({
      name: q.name,
      readPStates: q.readPStates.map((p) => p.name),
    })),
  }).pipe(
    Effect.map((graph) => ({
      definition,
      graph,
      depotsByName: new Map(definition.depots.map((d) => [d.name, d])),
      pstatesByName: new Map(definition.pstates.map((p) => [p.name, p])),
      stagesById: new Map(definition.topology.stages.map((s) => [s.id, s])),
      workflowTasksByName: new Map(workflowTasks.map((wf) => [wf.name, wf])),
      guardedCommandsByName: new Map(guardedCommands.map((c) => [c.name, c])),
      queryTopologiesByName: new Map(queryTopologies.map((q) => [q.name, q])),
      describe: () =>
        buildModuleManifest({
          moduleName: definition.name,
          topologyName: definition.topology.name,
          depots: definition.depots,
          pstates: definition.pstates,
          stages: definition.topology.stages,
          workflowTasks,
          guardedCommands,
          queryTopologies,
          graph,
        }),
    })),
  )
}

/**
 * Composes multiple cohesive domain slices into a single validated RamaModule,
 * deduplicating shared Depots/PStates by name while validating global DAG & single-writer ownership.
 */
export function composeModule(options: {
  readonly name: string
  readonly topologyName?: string
  readonly slices: readonly RamaSlice[]
}): Effect.Effect<ValidatedRamaModule, GraphValidationError> {
  const depotsMap = new Map<string, DepotRef>()
  const pstatesMap = new Map<string, PStateRef>()
  const stages: StageDefinition[] = []
  const workflowTasksMap = new Map<string, WorkflowTaskRef>()
  const guardedCommands: GuardedCommandRef[] = []
  const queryTopologies: QueryTopologyRef[] = []

  for (const slice of options.slices) {
    for (const d of slice.depots ?? []) depotsMap.set(d.name, d)
    for (const p of slice.pstates ?? []) pstatesMap.set(p.name, p)
    for (const s of slice.stages ?? []) stages.push(s)
    for (const wf of slice.workflowTasks ?? []) workflowTasksMap.set(wf.name, wf)
    for (const cmd of slice.guardedCommands ?? []) guardedCommands.push(cmd)
    for (const q of slice.queryTopologies ?? []) queryTopologies.push(q)
  }

  return defineRamaModule({
    name: options.name,
    depots: [...depotsMap.values()],
    pstates: [...pstatesMap.values()],
    topology: defineMicrobatchTopology({
      name: options.topologyName ?? options.name,
      stages,
    }),
    workflowTasks: [...workflowTasksMap.values()],
    guardedCommands,
    queryTopologies,
  })
}

// ─── Runtime Results, Events & Options ────────────────────────────────────────

export interface PStateChangeEvent {
  readonly offset: DepotOffset
  readonly generation: Generation
  readonly pstateName: string
  readonly key: string
  readonly kind: "microbatch" | "rebuild"
  readonly valueJson: string | undefined
}

export interface MicrobatchStats {
  readonly baseReads: number
  readonly stagedWrites: number
  readonly suppressedNoOpWrites: number
  readonly stagesExecuted: readonly string[]
}

export interface MicrobatchResult {
  readonly processed: number
  readonly fromOffset: DepotOffset
  readonly toOffset: DepotOffset
  readonly committedMutations: number
  readonly stagedWorkflows: number
  readonly quarantinedPoison: number
  readonly stats: MicrobatchStats
}

export interface RebuildOptions {
  readonly batchSize?: number
  /** Optional subset of changed stage IDs; only these stages + their downstream closure rebuild. */
  readonly targetStageIds?: readonly string[]
  /** Retain `previousGeneration` for instant rollback (default: true). */
  readonly keepPreviousGeneration?: boolean
}

export interface RebuildResult {
  readonly targetOffset: DepotOffset
  readonly generation: Generation
  readonly previousGeneration: Generation | null
  readonly mode: "pure_view_zero_replay" | "selective_depot_replay" | "full_depot_replay"
  readonly rebuiltStages: readonly string[]
  readonly depotRecordsReplayed: number
  readonly matchesPreviousSnapshot: boolean
}

export interface WorkflowDispatchResult {
  readonly attempted: number
  readonly completed: number
  readonly failed: number
}

export interface RamaRuntimeOptions {
  readonly defaultBatchSize?: number
  /** How undecodable or unknown-depot records are handled during microbatch ingestion. */
  readonly onPoisonRecord?: "quarantine" | "fail"
  /** Optional scoped background group-commit processor forked when building the runtime layer. */
  readonly backgroundProcessor?: {
    readonly flushIntervalMs: number
    readonly maxBatchSize?: number
  }
}

export interface RamaRuntimeService {
  readonly module: ValidatedRamaModule
  readonly storage: RamaStorageService
  readonly committedOffsetRef: SubscriptionRef.SubscriptionRef<DepotOffset>

  readonly append: <Name extends string, A, E>(
    depot: Depot<Name, A, E>,
    payload: NoInfer<A>,
    options: {
      readonly commandId: string
      readonly ackLevel?: AckLevel
      readonly timestamp?: DateTime.Utc
    },
  ) => Effect.Effect<
    { readonly offset: DepotOffset; readonly deduplicated: boolean },
    | CommandIdConflictError
    | StorageFaultError
    | CodecError
    | OwnershipViolationError
    | OffsetOutOfRangeError
    | UnknownDepotError
  >

  readonly processMicrobatch: (
    maxBatchSize?: number,
  ) => Effect.Effect<
    MicrobatchResult,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  readonly drain: (
    maxBatchSize?: number,
  ) => Effect.Effect<
    { readonly batches: number; readonly totalRecords: number; readonly committedOffset: DepotOffset },
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  /** Dispatches pending transactional outbox intents through Effect's `WorkflowEngine`. */
  readonly dispatchWorkflows: () => Effect.Effect<
    WorkflowDispatchResult,
    StorageFaultError,
    WorkflowEngine.WorkflowEngine
  >

  readonly runGuardedCommand: <
    Name extends string,
    Input,
    Output,
    ReadPStates extends PStateRef,
    EmitDepots extends DepotRef,
  >(
    command: GuardedCommandDefinition<Name, Input, Output, ReadPStates, EmitDepots>,
    input: Input,
    options?: { readonly now?: DateTime.Utc },
  ) => Effect.Effect<
    Output,
    | CommandRejectedError
    | CommandIdConflictError
    | StorageFaultError
    | CodecError
    | OwnershipViolationError
    | OffsetOutOfRangeError
    | UnknownDepotError
  >

  /** Executes a first-class QueryTopology against a consistent active-generation snapshot. */
  readonly query: <
    Name extends string,
    Input,
    Output,
    ReadPStates extends PStateRef,
  >(
    topology: QueryTopologyDefinition<Name, Input, Output, ReadPStates>,
    input: Input,
    options?: { readonly minOffset?: DepotOffset },
  ) => Effect.Effect<
    Output,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  // ── Direct Typed PState Reads & Pushed-Down Specter Selects ──

  readonly read: <Name extends string, K extends string, V, VE>(
    pstate: KeyValuePState<Name, K, V, VE>,
    key: K,
    options?: { readonly minOffset?: DepotOffset },
  ) => Effect.Effect<
    Option.Option<V>,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  readonly readAll: <Name extends string, K extends string, V, VE>(
    pstate: KeyValuePState<Name, K, V, VE>,
    options?: { readonly minOffset?: DepotOffset },
  ) => Effect.Effect<
    ReadonlyMap<K, V>,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  readonly readSubkey: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
    subKey: SK,
    options?: { readonly minOffset?: DepotOffset },
  ) => Effect.Effect<
    Option.Option<V>,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  readonly readPartition: <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
    options?: { readonly minOffset?: DepotOffset },
  ) => Effect.Effect<
    ReadonlyMap<SK, V>,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  readonly select: <Name extends string, K extends string, V, VE, Focus>(
    pstate: KeyValuePState<Name, K, V, VE>,
    key: K,
    path: PathNavigator<V, Focus>,
    options?: { readonly minOffset?: DepotOffset },
  ) => Effect.Effect<
    readonly Focus[],
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  /** Storage-pushed-down Specter select over a SubindexedPState (hits 1 row for SingleSubkey). */
  readonly selectSubindex: <Name extends string, PK extends string, SK extends string, V, VE, Focus>(
    pstate: SubindexedPState<Name, PK, SK, V, VE>,
    partitionKey: PK,
    path: SubindexPath<SK, V, Focus>,
    options?: { readonly minOffset?: DepotOffset },
  ) => Effect.Effect<
    readonly Focus[],
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  readonly queryTable: <
    Name extends string,
    K extends string,
    Row,
    RowE,
    Cols extends Readonly<Record<string, string | number | null>>,
  >(
    pstate: TablePState<Name, K, Row, RowE, Cols>,
    options?: TableQueryOptions & { readonly minOffset?: DepotOffset },
  ) => Effect.Effect<
    readonly Row[],
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  /** Scoped reactive Stream of changes for a KV PState key (isolates errors & emits on rebuilds). */
  readonly watch: <Name extends string, K extends string, V, VE>(
    pstate: KeyValuePState<Name, K, V, VE>,
    key: K,
  ) => Stream.Stream<
    {
      readonly offset: DepotOffset
      readonly generation: Generation
      readonly kind: "microbatch" | "rebuild"
      readonly current: Option.Option<V>
    },
    CodecError
  >

  readonly waitForOffset: (
    minOffset: DepotOffset,
  ) => Effect.Effect<
    DepotOffset,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  readonly rebuild: (
    options?: RebuildOptions,
  ) => Effect.Effect<
    RebuildResult,
    StorageFaultError | CodecError | OwnershipViolationError | OffsetOutOfRangeError | UnknownDepotError
  >

  readonly rollbackGeneration: () => Effect.Effect<Generation, StorageFaultError>

  readonly snapshot: () => Effect.Effect<CommittedSnapshot, StorageFaultError>
}

export class RamaRuntime extends Context.Service<RamaRuntime, RamaRuntimeService>()(
  "@gororobas/single-node-rama/RamaRuntime",
) {}

// ─── Snapshot Comparison Helper ───────────────────────────────────────────────

function snapshotsEqual(left: CommittedSnapshot, right: CommittedSnapshot): boolean {
  const allKv = new Set([...left.pstates.keys(), ...right.pstates.keys()])
  for (const name of allKv) {
    const l = left.pstates.get(name) ?? new Map<string, string>()
    const r = right.pstates.get(name) ?? new Map<string, string>()
    if (l.size !== r.size) return false
    for (const [k, v] of l) {
      if (r.get(k) !== v) return false
    }
  }

  const allTables = new Set([...left.tables.keys(), ...right.tables.keys()])
  for (const name of allTables) {
    const l = left.tables.get(name) ?? new Map<string, RawTableRow>()
    const r = right.tables.get(name) ?? new Map<string, RawTableRow>()
    if (l.size !== r.size) return false
    for (const [k, lv] of l) {
      const rv = r.get(k)
      if (
        rv === undefined ||
        rv.valueJson !== lv.valueJson ||
        rv.category !== lv.category ||
        rv.priority !== lv.priority ||
        rv.sortKey !== lv.sortKey ||
        rv.searchText !== lv.searchText
      ) {
        return false
      }
    }
  }
  return true
}

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

function toTableRowColumns(raw: Readonly<Record<string, string | number | null>>): TableRowColumns {
  return {
    category: typeof raw.category === "string" ? raw.category : null,
    priority: typeof raw.priority === "number" ? raw.priority : 0,
    sortKey: typeof raw.sortKey === "number" ? raw.sortKey : 0,
    searchText: typeof raw.searchText === "string" ? raw.searchText : null,
  }
}

// ─── Core Runtime Constructor (Scoped Effect v4 Resource) ─────────────────────

export const makeRamaRuntime = Effect.fn("Rama.makeRuntime")(function* (
  module: ValidatedRamaModule,
  storage: RamaStorageService,
  options: RamaRuntimeOptions = {},
): Effect.fn.Return<RamaRuntimeService, StorageFaultError, Scope.Scope> {
  yield* storage.initialize()

  const defaultBatchSize = options.defaultBatchSize ?? 64
  const onPoisonRecord = options.onPoisonRecord ?? "quarantine"
  const initialMeta = yield* storage.getMeta()

  // Unified writeGate closes the TOCTOU hole between concurrent `append` and `runGuardedCommand`!
  const writeGate = yield* Semaphore.make(1)
  const microbatchGate = yield* Semaphore.make(1)
  const committedOffsetRef = yield* SubscriptionRef.make<DepotOffset>(initialMeta.committedOffset)
  const changePubSub = yield* PubSub.unbounded<PStateChangeEvent>()

  // ── Shared Batch Staging Pass (Live Microbatch + Shadow Disk Backfill + Pure-View Rebuild) ──

  const runStagesOverOverlay = (input: {
    readonly rawRecords: readonly RawDepotRecord[]
    readonly batchToOffset: DepotOffset
    readonly activeStageIds: ReadonlySet<string>
    readonly seedAllActiveStages: boolean
    readonly baseGeneration?: Generation
    readonly suppressWorkflows: boolean
  }) =>
    Effect.gen(function* () {
      const recordsByDepot = new Map<string, DepotRecord<unknown>[]>()
      const touchedDepots = new Set<string>()
      const poisonRecords: PoisonRecord[] = []
      const nowMs = yield* Clock.currentTimeMillis

      for (const raw of input.rawRecords) {
        const depot = module.depotsByName.get(raw.depot)
        if (depot === undefined) {
          if (onPoisonRecord === "fail") {
            return yield* Effect.fail(
              new UnknownDepotError({ depot: raw.depot, offset: raw.offset }),
            )
          }
          poisonRecords.push({
            offset: raw.offset,
            depot: raw.depot,
            commandId: raw.commandId,
            errorMessage: `Unknown depot "${raw.depot}"`,
            quarantinedAtMs: nowMs,
          })
          continue
        }

        const decodedExit = yield* Effect.result(
          depot.decodeJsonEffect(raw.payloadJson, raw.schemaVersion),
        )
        if (decodedExit._tag === "Failure") {
          if (onPoisonRecord === "fail") {
            return yield* Effect.fail(decodedExit.failure)
          }
          poisonRecords.push({
            offset: raw.offset,
            depot: raw.depot,
            commandId: raw.commandId,
            errorMessage: decodedExit.failure.message,
            quarantinedAtMs: nowMs,
          })
          continue
        }

        const bucket = recordsByDepot.get(raw.depot) ?? []
        bucket.push({
          offset: raw.offset,
          depot: raw.depot,
          schemaVersion: raw.schemaVersion,
          commandId: raw.commandId,
          payload: decodedExit.success,
          appendedAt: DateTime.makeUnsafe(raw.appendedAtMs),
          traceContext: parseTraceParent(raw.traceParent),
        })
        recordsByDepot.set(raw.depot, bucket)
        touchedDepots.add(raw.depot)
      }

      // Overlay tracks mutations within this batch:
      // kvOverlay: pstateName -> compositeKey -> string (put) | null (delete)
      const kvOverlay = new Map<string, Map<string, string | null>>()
      const kvReadCache = new Map<string, Map<string, string | undefined>>()
      const kvPartitionCache = new Map<string, Map<string, Map<string, string>>>()
      const kvFullCache = new Map<string, Map<string, string>>()

      const tableOverlay = new Map<string, Map<string, RawTableRow | null>>()
      const tableFullCache = new Map<string, Map<string, RawTableRow>>()

      const deltaKeysByPState = new Map<string, Set<string>>()
      const stagedWorkflows: OutboxWorkflowInput[] = []
      const stagedWorkflowKeys = new Set<string>()
      const batchTraceParent = yield* currentTraceParent()

      let baseReads = 0
      let stagedWrites = 0
      let suppressedNoOpWrites = 0
      const stagesExecuted: string[] = []

      const compositeKey = (pk: string, sk: string) =>
        sk === "" ? pk : `${pk}${SUBKEY_SEPARATOR}${sk}`

      const markDelta = (pstateName: string, partitionKey: string) => {
        let set = deltaKeysByPState.get(pstateName)
        if (set === undefined) {
          set = new Set<string>()
          deltaKeysByPState.set(pstateName, set)
        }
        set.add(partitionKey)
      }

      const readRawEntry = (pstateName: string, pk: string, sk: string) =>
        Effect.gen(function* () {
          const ck = compositeKey(pk, sk)
          const staged = kvOverlay.get(pstateName)
          if (staged !== undefined && staged.has(ck)) {
            const val = staged.get(ck)
            return val === null ? undefined : val
          }
          const full = kvFullCache.get(pstateName)
          if (full !== undefined) return full.get(ck)

          if (sk !== "") {
            const partCache = kvPartitionCache.get(pstateName)?.get(pk)
            if (partCache !== undefined) return partCache.get(sk)
          }

          const pointCache = kvReadCache.get(pstateName)
          if (pointCache !== undefined && pointCache.has(ck)) {
            return pointCache.get(ck)
          }

          baseReads += 1
          const loaded = yield* storage.readEntry(pstateName, pk, sk, input.baseGeneration)
          let cache = pointCache
          if (cache === undefined) {
            cache = new Map()
            kvReadCache.set(pstateName, cache)
          }
          cache.set(ck, loaded)
          return loaded
        })

      const readRawPartition = (pstateName: string, pk: string) =>
        Effect.gen(function* () {
          let pMap = kvPartitionCache.get(pstateName)
          if (pMap === undefined) {
            pMap = new Map()
            kvPartitionCache.set(pstateName, pMap)
          }
          let base = pMap.get(pk)
          if (base === undefined) {
            baseReads += 1
            const loaded = yield* storage.readPartition(pstateName, pk, input.baseGeneration)
            base = new Map(loaded)
            pMap.set(pk, base)
          }
          const merged = new Map(base)
          const staged = kvOverlay.get(pstateName)
          if (staged !== undefined) {
            const prefix = `${pk}${SUBKEY_SEPARATOR}`
            for (const [ck, val] of staged) {
              if (!ck.startsWith(prefix)) continue
              const sk = ck.slice(prefix.length)
              if (val === null) merged.delete(sk)
              else merged.set(sk, val)
            }
          }
          const sorted = [...merged.entries()].sort(([a], [b]) => compareStrings(a, b))
          return new Map(sorted)
        })

      const readRawAll = (pstateName: string) =>
        Effect.gen(function* () {
          let base = kvFullCache.get(pstateName)
          if (base === undefined) {
            baseReads += 1
            const loaded = yield* storage.readAllEntries(pstateName, input.baseGeneration)
            base = new Map(loaded)
            kvFullCache.set(pstateName, base)
          }
          const merged = new Map(base)
          const staged = kvOverlay.get(pstateName)
          if (staged !== undefined) {
            for (const [ck, val] of staged) {
              if (val === null) merged.delete(ck)
              else merged.set(ck, val)
            }
          }
          const sorted = [...merged.entries()].sort(([a], [b]) => compareStrings(a, b))
          return new Map(sorted)
        })

      const writeRawEntry = (pstateName: string, pk: string, sk: string, valueJson: string) =>
        Effect.gen(function* () {
          const existing = yield* readRawEntry(pstateName, pk, sk)
          if (existing === valueJson) {
            suppressedNoOpWrites += 1
            return false
          }
          let staged = kvOverlay.get(pstateName)
          if (staged === undefined) {
            staged = new Map()
            kvOverlay.set(pstateName, staged)
          }
          staged.set(compositeKey(pk, sk), valueJson)
          markDelta(pstateName, pk)
          stagedWrites += 1
          return true
        })

      const deleteRawEntry = (pstateName: string, pk: string, sk: string) =>
        Effect.gen(function* () {
          const existing = yield* readRawEntry(pstateName, pk, sk)
          if (existing === undefined) {
            suppressedNoOpWrites += 1
            return false
          }
          let staged = kvOverlay.get(pstateName)
          if (staged === undefined) {
            staged = new Map()
            kvOverlay.set(pstateName, staged)
          }
          staged.set(compositeKey(pk, sk), null)
          markDelta(pstateName, pk)
          stagedWrites += 1
          return true
        })

      const readRawTableRow = (pstateName: string, rowKey: string) =>
        Effect.gen(function* () {
          const staged = tableOverlay.get(pstateName)
          if (staged !== undefined && staged.has(rowKey)) {
            const val = staged.get(rowKey)
            return val === null ? undefined : val
          }
          const full = tableFullCache.get(pstateName)
          if (full !== undefined) return full.get(rowKey)
          baseReads += 1
          return yield* storage.readTableRow(pstateName, rowKey, input.baseGeneration)
        })

      const readRawTableAll = (pstateName: string) =>
        Effect.gen(function* () {
          let base = tableFullCache.get(pstateName)
          if (base === undefined) {
            baseReads += 1
            const loaded = yield* storage.queryTableRows(pstateName, undefined, input.baseGeneration)
            base = new Map(loaded.map((r) => [r.rowKey, r]))
            tableFullCache.set(pstateName, base)
          }
          const merged = new Map(base)
          const staged = tableOverlay.get(pstateName)
          if (staged !== undefined) {
            for (const [k, v] of staged) {
              if (v === null) merged.delete(k)
              else merged.set(k, v)
            }
          }
          return merged
        })

      const upsertRawTableRow = (pstateName: string, row: RawTableRow) =>
        Effect.gen(function* () {
          const existing = yield* readRawTableRow(pstateName, row.rowKey)
          if (
            existing !== undefined &&
            existing.valueJson === row.valueJson &&
            existing.category === row.category &&
            existing.priority === row.priority &&
            existing.sortKey === row.sortKey &&
            existing.searchText === row.searchText
          ) {
            suppressedNoOpWrites += 1
            return false
          }
          let staged = tableOverlay.get(pstateName)
          if (staged === undefined) {
            staged = new Map()
            tableOverlay.set(pstateName, staged)
          }
          staged.set(row.rowKey, row)
          markDelta(pstateName, row.rowKey)
          stagedWrites += 1
          return true
        })

      const deleteRawTableRow = (pstateName: string, rowKey: string) =>
        Effect.gen(function* () {
          const existing = yield* readRawTableRow(pstateName, rowKey)
          if (existing === undefined) {
            suppressedNoOpWrites += 1
            return false
          }
          let staged = tableOverlay.get(pstateName)
          if (staged === undefined) {
            staged = new Map()
            tableOverlay.set(pstateName, staged)
          }
          staged.set(rowKey, null)
          markDelta(pstateName, rowKey)
          stagedWrites += 1
          return true
        })

      // Execute stages in validated topological order
      for (const stageId of module.graph.topologicalOrder) {
        if (!input.activeStageIds.has(stageId)) continue
        const stage = module.stagesById.get(stageId)
        if (stage === undefined) continue

        const hasInputRecords = stage.inputDepots.some((d) => touchedDepots.has(d.name))
        const hasDeltaInputs = stage.inputPStates.some((p) => {
          const delta = deltaKeysByPState.get(p.name)
          return delta !== undefined && delta.size > 0
        })

        if (!input.seedAllActiveStages && !hasInputRecords && !hasDeltaInputs) continue

        stagesExecuted.push(stageId)

        const readablePStates = new Set<string>([
          ...stage.inputPStates.map((p) => p.name),
          ...stage.outputPStates.map((p) => p.name),
        ])
        const writablePStates = new Set<string>(stage.outputPStates.map((p) => p.name))
        const declaredWorkflows = new Set<string>(stage.workflows.map((wf) => wf.name))

        const assertReadable = (pstateName: string) =>
          readablePStates.has(pstateName)
            ? Effect.void
            : Effect.fail(
                new OwnershipViolationError({
                  stageId,
                  targetName: pstateName,
                  operation: "read",
                }),
              )

        const assertWritable = (pstateName: string, operation: "write" | "remove") =>
          writablePStates.has(pstateName)
            ? Effect.void
            : Effect.fail(
                new OwnershipViolationError({
                  stageId,
                  targetName: pstateName,
                  operation,
                }),
              )

        const ctx: StageContext<any, any, any, any> = {
          batchToOffset: input.batchToOffset,

          records: (depot) => (recordsByDepot.get(depot.name) ?? []) as readonly any[],

          recordsInOrder: (depots) => {
            const merged: { readonly depot: string; readonly record: DepotRecord<unknown> }[] = []
            for (const depot of depots) {
              for (const record of recordsByDepot.get(depot.name) ?? []) {
                merged.push({ depot: depot.name, record })
              }
            }
            merged.sort((a, b) => a.record.offset - b.record.offset)
            return merged as readonly any[]
          },

          deltaKeys: (pstate) => {
            const rawSet = deltaKeysByPState.get(pstate.name)
            return (rawSet === undefined ? new Set() : new Set(rawSet)) as ReadonlySet<any>
          },

          read: <Name extends string, K extends string, V, VE>(
            pstate: KeyValuePState<Name, K, V, VE>,
            key: K,
          ) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              const rawJson = yield* readRawEntry(pstate.name, key, "")
              if (rawJson === undefined) return Option.none<V>()
              return Option.some(yield* decodePStateValue(pstate.name, pstate.valueSchema, rawJson))
            }),

          readAll: <Name extends string, K extends string, V, VE>(
            pstate: KeyValuePState<Name, K, V, VE>,
          ) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              const rawEntries = yield* readRawAll(pstate.name)
              const decoded = new Map<K, V>()
              for (const [rawKey, rawVal] of rawEntries) {
                const k = yield* decodePStateKey(pstate.name, pstate.keySchema, rawKey)
                const v = yield* decodePStateValue(pstate.name, pstate.valueSchema, rawVal)
                decoded.set(k, v)
              }
              return decoded
            }),

          write: (pstate, key, value) =>
            Effect.gen(function* () {
              yield* assertWritable(pstate.name, "write")
              const encoded = yield* encodePStateValue(pstate.name, pstate.valueSchema, value)
              return yield* writeRawEntry(pstate.name, key, "", encoded)
            }),

          remove: (pstate, key) =>
            Effect.gen(function* () {
              yield* assertWritable(pstate.name, "remove")
              return yield* deleteRawEntry(pstate.name, key, "")
            }),

          transform: <Name extends string, K extends string, V, VE, Focus>(
            pstate: KeyValuePState<Name, K, V, VE>,
            key: K,
            path: PathNavigator<V, Focus>,
            fn: (focus: Focus) => Focus,
          ) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              yield* assertWritable(pstate.name, "write")
              const rawJson = yield* readRawEntry(pstate.name, key, "")
              if (rawJson === undefined) return false
              const current = yield* decodePStateValue(pstate.name, pstate.valueSchema, rawJson)
              const next = path.transform(current, fn)
              const encoded = yield* encodePStateValue(pstate.name, pstate.valueSchema, next)
              return yield* writeRawEntry(pstate.name, key, "", encoded)
            }),

          readSubkey: <Name extends string, PK extends string, SK extends string, V, VE>(
            pstate: SubindexedPState<Name, PK, SK, V, VE>,
            pk: PK,
            sk: SK,
          ) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              const rawJson = yield* readRawEntry(pstate.name, pk, sk)
              if (rawJson === undefined) return Option.none<V>()
              return Option.some(yield* decodePStateValue(pstate.name, pstate.valueSchema, rawJson))
            }),

          readPartition: <Name extends string, PK extends string, SK extends string, V, VE>(
            pstate: SubindexedPState<Name, PK, SK, V, VE>,
            pk: PK,
          ) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              const rawPart = yield* readRawPartition(pstate.name, pk)
              const decoded = new Map<SK, V>()
              for (const [rawSk, rawVal] of rawPart) {
                const sk = yield* decodePStateKey(pstate.name, pstate.subKeySchema, rawSk)
                const v = yield* decodePStateValue(pstate.name, pstate.valueSchema, rawVal)
                decoded.set(sk, v)
              }
              return decoded
            }),

          readAllPartitions: <Name extends string, PK extends string, SK extends string, V, VE>(
            pstate: SubindexedPState<Name, PK, SK, V, VE>,
          ) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              const rawAll = yield* readRawAll(pstate.name)
              const result = new Map<PK, Map<SK, V>>()
              for (const [ck, rawVal] of rawAll) {
                const sep = ck.indexOf(SUBKEY_SEPARATOR)
                if (sep === -1) continue
                const rawPk = ck.slice(0, sep)
                const rawSk = ck.slice(sep + 1)
                const pk = yield* decodePStateKey(pstate.name, pstate.partitionKeySchema, rawPk)
                const sk = yield* decodePStateKey(pstate.name, pstate.subKeySchema, rawSk)
                const v = yield* decodePStateValue(pstate.name, pstate.valueSchema, rawVal)
                let inner = result.get(pk)
                if (inner === undefined) {
                  inner = new Map<SK, V>()
                  result.set(pk, inner)
                }
                inner.set(sk, v)
              }
              return result
            }),

          writeSubkey: (pstate, pk, sk, value) =>
            Effect.gen(function* () {
              yield* assertWritable(pstate.name, "write")
              const encoded = yield* encodePStateValue(pstate.name, pstate.valueSchema, value)
              return yield* writeRawEntry(pstate.name, pk, sk, encoded)
            }),

          removeSubkey: (pstate, pk, sk) =>
            Effect.gen(function* () {
              yield* assertWritable(pstate.name, "remove")
              return yield* deleteRawEntry(pstate.name, pk, sk)
            }),

          transformSubindex: <
            Name extends string,
            PK extends string,
            SK extends string,
            V,
            VE,
            Focus,
          >(
            pstate: SubindexedPState<Name, PK, SK, V, VE>,
            pk: PK,
            path: SubindexPath<SK, V, Focus>,
            fn: (focus: Focus) => Focus,
          ) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              yield* assertWritable(pstate.name, "write")
              if (path._tag === "SingleSubkey") {
                const rawJson = yield* readRawEntry(pstate.name, pk, path.subKey)
                if (rawJson === undefined) return 0
                const current = yield* decodePStateValue(pstate.name, pstate.valueSchema, rawJson)
                const next = path.valuePath.transform(current, fn)
                const encoded = yield* encodePStateValue(pstate.name, pstate.valueSchema, next)
                const changed = yield* writeRawEntry(pstate.name, pk, path.subKey, encoded)
                return changed ? 1 : 0
              }
              const rawPart = yield* readRawPartition(pstate.name, pk)
              let count = 0
              for (const [rawSk, rawVal] of rawPart) {
                const sk = yield* decodePStateKey(pstate.name, pstate.subKeySchema, rawSk)
                if (path.subKeyPredicate !== undefined && !path.subKeyPredicate(sk)) continue
                const val = yield* decodePStateValue(pstate.name, pstate.valueSchema, rawVal)
                const next = path.valuePath.transform(val, fn)
                const encoded = yield* encodePStateValue(pstate.name, pstate.valueSchema, next)
                if (yield* writeRawEntry(pstate.name, pk, sk, encoded)) count += 1
              }
              return count
            }),

          readTableRow: <
            Name extends string,
            K extends string,
            Row,
            RowE,
            Cols extends Readonly<Record<string, string | number | null>>,
          >(
            pstate: TablePState<Name, K, Row, RowE, Cols>,
            rowKey: K,
          ) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              const raw = yield* readRawTableRow(pstate.name, rowKey)
              if (raw === undefined) return Option.none<Row>()
              return Option.some(
                yield* decodePStateValue(pstate.name, pstate.valueSchema, raw.valueJson),
              )
            }),

          queryTable: (pstate, queryOptions) =>
            Effect.gen(function* () {
              yield* assertReadable(pstate.name)
              const all = yield* readRawTableAll(pstate.name)
              let rows = [...all.values()]
              if (queryOptions?.category !== undefined) {
                rows = rows.filter((r) => r.category === queryOptions.category)
              }
              if (
                queryOptions?.searchContains !== undefined &&
                queryOptions.searchContains.trim() !== ""
              ) {
                const needle = queryOptions.searchContains.trim().toLowerCase()
                rows = rows.filter((r) => (r.searchText ?? "").toLowerCase().includes(needle))
              }
              rows.sort((a, b) => {
                if (a.priority !== b.priority) return a.priority - b.priority
                if (a.sortKey !== b.sortKey) return a.sortKey - b.sortKey
                return compareStrings(a.rowKey, b.rowKey)
              })
              const start = queryOptions?.offset ?? 0
              const end = queryOptions?.limit !== undefined ? start + queryOptions.limit : undefined
              const sliced = rows.slice(start, end)
              const decoded: any[] = []
              for (const row of sliced) {
                decoded.push(
                  yield* decodePStateValue(pstate.name, pstate.valueSchema, row.valueJson),
                )
              }
              return decoded
            }),

          upsertTableRow: (pstate, rowKey, row) =>
            Effect.gen(function* () {
              yield* assertWritable(pstate.name, "write")
              const valueJson = yield* encodePStateValue(pstate.name, pstate.valueSchema, row)
              const cols = toTableRowColumns(pstate.extractColumns(row))
              return yield* upsertRawTableRow(pstate.name, {
                rowKey,
                valueJson,
                category: cols.category ?? null,
                priority: cols.priority ?? 0,
                sortKey: cols.sortKey ?? 0,
                searchText: cols.searchText ?? null,
              })
            }),

          deleteTableRow: (pstate, rowKey) =>
            Effect.gen(function* () {
              yield* assertWritable(pstate.name, "remove")
              return yield* deleteRawTableRow(pstate.name, rowKey)
            }),

          enqueueWorkflow: (task, wfOptions) =>
            Effect.gen(function* () {
              if (!declaredWorkflows.has(task.name)) {
                return yield* Effect.fail(
                  new OwnershipViolationError({
                    stageId,
                    targetName: task.name,
                    operation: "enqueueWorkflow",
                  }),
                )
              }
              // Formal invariant: rebuilds NEVER emit side-effecting workflows.
              if (input.suppressWorkflows) return
              if (stagedWorkflowKeys.has(wfOptions.idempotencyKey)) return
              const payloadJson: string = yield* task.encodePayloadJson(wfOptions.payload)
              stagedWorkflowKeys.add(wfOptions.idempotencyKey)
              stagedWorkflows.push({
                idempotencyKey: wfOptions.idempotencyKey,
                workflowName: task.name,
                sourceOffset: input.batchToOffset,
                payloadJson,
                traceParent: batchTraceParent,
              })
            }) as Effect.Effect<void, OwnershipViolationError | CodecError>,
        }

        yield* stage.run(ctx).pipe(
          Effect.withSpan(`rama.stage.${stageId}`, {
            attributes: {
              "rama.stage.id": stageId,
              "rama.stage.kind": stage.kind,
              "rama.batch.to_offset": input.batchToOffset,
            },
          }),
        )
      }

      const mutations: PStateMutation[] = []
      for (const [pstateName, table] of kvOverlay) {
        for (const [ck, valueJson] of table) {
          const sep = ck.indexOf(SUBKEY_SEPARATOR)
          const partitionKey = sep === -1 ? ck : ck.slice(0, sep)
          const subKey = sep === -1 ? "" : ck.slice(sep + 1)
          if (valueJson === null) {
            mutations.push({ kind: "delete", pstateName, partitionKey, subKey })
          } else {
            mutations.push({ kind: "put", pstateName, partitionKey, subKey, valueJson })
          }
        }
      }
      for (const [pstateName, table] of tableOverlay) {
        for (const [rowKey, row] of table) {
          if (row === null) {
            mutations.push({ kind: "deleteTableRow", pstateName, rowKey })
          } else {
            mutations.push({
              kind: "upsertTableRow",
              pstateName,
              rowKey,
              valueJson: row.valueJson,
              columns: {
                category: row.category,
                priority: row.priority,
                sortKey: row.sortKey,
                searchText: row.searchText,
              },
            })
          }
        }
      }

      return {
        mutations,
        stagedWorkflows,
        poisonRecords,
        kvOverlay,
        stats: {
          baseReads,
          stagedWrites,
          suppressedNoOpWrites,
          stagesExecuted,
        } satisfies MicrobatchStats,
      }
    })

  // ── Microbatch Execution ──

  const allStageIds = new Set(module.graph.topologicalOrder)

  const processMicrobatchUnlocked = (maxBatchSize: number) =>
    Effect.gen(function* () {
      const startMs = yield* Clock.currentTimeMillis
      const meta = yield* storage.getMeta()
      const expectedOffset = meta.committedOffset
      const rawRecords = yield* storage.readDepotRange({
        afterOffset: expectedOffset,
        limit: maxBatchSize,
      })

      if (rawRecords.length === 0) {
        return {
          processed: 0,
          fromOffset: expectedOffset,
          toOffset: expectedOffset,
          committedMutations: 0,
          stagedWorkflows: 0,
          quarantinedPoison: 0,
          stats: { baseReads: 0, stagedWrites: 0, suppressedNoOpWrites: 0, stagesExecuted: [] },
        } satisfies MicrobatchResult
      }

      const lastRecord = rawRecords[rawRecords.length - 1]
      const nextOffset = lastRecord !== undefined ? lastRecord.offset : expectedOffset

      // Collect W3C SpanLinks from all ingested records for OTEL fan-in correlation.
      const spanLinks: Tracer.SpanLink[] = []
      for (const raw of rawRecords) {
        const parsed = parseTraceParent(raw.traceParent)
        if (parsed !== null) {
          spanLinks.push({
            span: Tracer.externalSpan({
              traceId: parsed.traceId,
              spanId: parsed.spanId,
              sampled: parsed.sampled,
            }),
            attributes: { "rama.depot": raw.depot, "rama.offset": raw.offset },
          })
        }
      }

      const staged = yield* runStagesOverOverlay({
        rawRecords,
        batchToOffset: nextOffset,
        activeStageIds: allStageIds,
        seedAllActiveStages: false,
        suppressWorkflows: false,
      }).pipe(
        Effect.withSpan("rama.microbatch", {
          links: spanLinks,
          attributes: {
            "rama.topology": storage.topologyName,
            "rama.from_offset": expectedOffset,
            "rama.to_offset": nextOffset,
            "rama.batch_size": rawRecords.length,
          },
        }),
      )

      // Single atomic commit of PStates + checkpoint offset + workflow outbox + poison records.
      yield* storage.commitMicrobatch({
        expectedOffset,
        nextOffset,
        mutations: staged.mutations,
        outboxWorkflows: staged.stagedWorkflows,
        poisonRecords: staged.poisonRecords,
      })

      // Update committedOffset SubscriptionRef BEFORE notifying PubSub watchers so ack waiters
      // NEVER hang even if a downstream stream consumer fails!
      yield* SubscriptionRef.set(committedOffsetRef, nextOffset)

      // Publish changed KV keys to PubSub (non-blocking, error-isolated).
      for (const [pstateName, table] of staged.kvOverlay) {
        for (const [ck, val] of table) {
          if (ck.includes(SUBKEY_SEPARATOR)) continue
          const evt: PStateChangeEvent = {
            offset: nextOffset,
            generation: meta.activeGeneration,
            pstateName,
            key: ck,
            kind: "microbatch",
            valueJson: val === null ? undefined : val,
          }
          yield* PubSub.publish(changePubSub, evt)
        }
      }

      const elapsedMs = (yield* Clock.currentTimeMillis) - startMs
      const latestOffset = yield* storage.getLatestDepotOffset()
      yield* Metric.update(RamaMetrics.depotLag, Math.max(0, latestOffset - nextOffset))
      yield* Metric.update(RamaMetrics.microbatchDurationMs, elapsedMs)
      if (staged.mutations.length > 0) {
        yield* Metric.update(RamaMetrics.mutationsTotal, staged.mutations.length)
      }
      if (staged.poisonRecords.length > 0) {
        yield* Metric.update(RamaMetrics.poisonRecordsTotal, staged.poisonRecords.length)
      }

      return {
        processed: rawRecords.length,
        fromOffset: expectedOffset,
        toOffset: nextOffset,
        committedMutations: staged.mutations.length,
        stagedWorkflows: staged.stagedWorkflows.length,
        quarantinedPoison: staged.poisonRecords.length,
        stats: staged.stats,
      } satisfies MicrobatchResult
    })

  const processMicrobatch: RamaRuntimeService["processMicrobatch"] = (
    maxBatchSize = defaultBatchSize,
  ) => microbatchGate.withPermits(1)(processMicrobatchUnlocked(maxBatchSize))

  const drainUpToUnlocked = (maxBatchSize: number, stopAtOffset?: DepotOffset) =>
    Effect.gen(function* () {
      let batches = 0
      let totalRecords = 0
      let committedOffset = yield* storage.getCommittedOffset()
      while (stopAtOffset === undefined || committedOffset < stopAtOffset) {
        const result = yield* processMicrobatchUnlocked(maxBatchSize)
        committedOffset = result.toOffset
        if (result.processed === 0) break
        batches += 1
        totalRecords += result.processed
      }
      return { batches, totalRecords, committedOffset }
    })

  const drain: RamaRuntimeService["drain"] = (maxBatchSize = defaultBatchSize) =>
    microbatchGate.withPermits(1)(drainUpToUnlocked(maxBatchSize))

  /**
   * Bounded linearizable offset wait:
   * - Stops as soon as `committedOffset >= minOffset` (no unbounded head-of-line drain!).
   * - Uses `SubscriptionRef` instead of a manual `Deferred` Set (zero waiter leaks on failure/interrupt).
   */
  const waitForOffset: RamaRuntimeService["waitForOffset"] = Effect.fn("Rama.waitForOffset")(
    function* (minOffset: DepotOffset) {
      const current = yield* SubscriptionRef.get(committedOffsetRef)
      if (current >= minOffset) return current

      // If no background processor is running, drive bounded batches ONLY up to minOffset.
      if (options.backgroundProcessor === undefined) {
        const res = yield* microbatchGate.withPermits(1)(
          drainUpToUnlocked(defaultBatchSize, minOffset),
        )
        if (res.committedOffset >= minOffset) return res.committedOffset
      }

      // Wait reactively on committedOffsetRef until >= minOffset.
      const reached = yield* SubscriptionRef.changes(committedOffsetRef).pipe(
        Stream.filter((offset) => offset >= minOffset),
        Stream.runHead,
      )
      return Option.getOrElse(reached, () => minOffset)
    },
  )

  const appendRaw = (
    depot: Depot<any, any, any>,
    payload: unknown,
    appendOptions: {
      readonly commandId: string
      readonly timestamp?: DateTime.Utc
    },
  ) =>
    Effect.gen(function* () {
      const payloadJson = yield* depot.encodeJsonEffect(payload)
      const appendedAtMs =
        appendOptions.timestamp !== undefined
          ? DateTime.toEpochMillis(appendOptions.timestamp)
          : yield* Clock.currentTimeMillis
      const traceParent = yield* currentTraceParent()

      return yield* storage.appendDepotRecord({
        depot: depot.name,
        schemaVersion: depot.currentVersion,
        commandId: appendOptions.commandId,
        payloadJson,
        appendedAtMs,
        traceParent,
      })
    })

  /**
   * Appends a record to a depot, acquiring `writeGate` so plain appends can NEVER race
   * inside a `runGuardedCommand`'s catch-up -> check -> append critical section!
   */
  const append: RamaRuntimeService["append"] = Effect.fn("Rama.append")(function* (
    depot,
    payload,
    appendOptions,
  ) {
    const result = yield* writeGate.withPermits(1)(
      appendRaw(depot, payload, {
        commandId: appendOptions.commandId,
        ...(appendOptions.timestamp !== undefined ? { timestamp: appendOptions.timestamp } : {}),
      }),
    )

    const ackLevel: AckLevel = appendOptions.ackLevel ?? "ack"
    if (ackLevel === "ack") {
      yield* waitForOffset(result.offset)
    }

    return result
  })

  // ── Typed Committed Read Helpers ──

  const readCommittedEntry = <Name extends string, K extends string, V, VE>(
    pstate: KeyValuePState<Name, K, V, VE>,
    key: K,
    generation?: Generation,
  ): Effect.Effect<Option.Option<V>, StorageFaultError | CodecError> =>
    Effect.gen(function* () {
      const raw = yield* storage.readEntry(pstate.name, key, "", generation)
      if (raw === undefined) return Option.none()
      return Option.some(yield* decodePStateValue(pstate.name, pstate.valueSchema, raw))
    })

  const readCommittedAll = <Name extends string, K extends string, V, VE>(
    pstate: KeyValuePState<Name, K, V, VE>,
    generation?: Generation,
  ): Effect.Effect<ReadonlyMap<K, V>, StorageFaultError | CodecError> =>
    Effect.gen(function* () {
      const rawEntries = yield* storage.readAllEntries(pstate.name, generation)
      const result = new Map<K, V>()
      for (const [rawKey, rawVal] of rawEntries) {
        const k = yield* decodePStateKey(pstate.name, pstate.keySchema, rawKey)
        const v = yield* decodePStateValue(pstate.name, pstate.valueSchema, rawVal)
        result.set(k, v)
      }
      return result
    })

  const readCommittedSubkey = <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: SubindexedPState<Name, PK, SK, V, VE>,
    pk: PK,
    sk: SK,
    generation?: Generation,
  ): Effect.Effect<Option.Option<V>, StorageFaultError | CodecError> =>
    Effect.gen(function* () {
      const raw = yield* storage.readEntry(pstate.name, pk, sk, generation)
      if (raw === undefined) return Option.none()
      return Option.some(yield* decodePStateValue(pstate.name, pstate.valueSchema, raw))
    })

  const readCommittedPartition = <Name extends string, PK extends string, SK extends string, V, VE>(
    pstate: SubindexedPState<Name, PK, SK, V, VE>,
    pk: PK,
    generation?: Generation,
  ): Effect.Effect<ReadonlyMap<SK, V>, StorageFaultError | CodecError> =>
    Effect.gen(function* () {
      const rawPart = yield* storage.readPartition(pstate.name, pk, generation)
      const result = new Map<SK, V>()
      for (const [rawSk, rawVal] of rawPart) {
        const sk = yield* decodePStateKey(pstate.name, pstate.subKeySchema, rawSk)
        const v = yield* decodePStateValue(pstate.name, pstate.valueSchema, rawVal)
        result.set(sk, v)
      }
      return result
    })

  const queryCommittedTable = <
    Name extends string,
    K extends string,
    Row,
    RowE,
    Cols extends Readonly<Record<string, string | number | null>>,
  >(
    pstate: TablePState<Name, K, Row, RowE, Cols>,
    queryOptions?: TableQueryOptions,
    generation?: Generation,
  ): Effect.Effect<readonly Row[], StorageFaultError | CodecError> =>
    Effect.gen(function* () {
      const rawRows = yield* storage.queryTableRows(pstate.name, queryOptions, generation)
      const decoded: Row[] = []
      for (const raw of rawRows) {
        decoded.push(yield* decodePStateValue(pstate.name, pstate.valueSchema, raw.valueJson))
      }
      return decoded
    })

  // ── Guarded Command Execution (TOCTOU-Safe under Unified writeGate) ──

  const runGuardedCommand: RamaRuntimeService["runGuardedCommand"] = Effect.fn(
    "Rama.runGuardedCommand",
  )(function* (command, input, cmdOptions) {
    return yield* writeGate.withPermits(1)(
      Effect.gen(function* () {
        const allowedReads = new Set(command.readPStates.map((p) => p.name))
        const allowedDepots = new Set(command.emitDepots.map((d) => d.name))

        // Catch up to latest depot offset WHILE holding writeGate so NO concurrent `append` can sneak in!
        yield* drain(defaultBatchSize)

        const now =
          cmdOptions?.now ?? DateTime.makeUnsafe(yield* Clock.currentTimeMillis)
        let emittedAny = false

        const output = yield* command.run({
          input,
          now,
          read: (pstate, key) =>
            allowedReads.has(pstate.name)
              ? readCommittedEntry(pstate, key)
              : Effect.fail(
                  new OwnershipViolationError({
                    stageId: `command:${command.name}`,
                    targetName: pstate.name,
                    operation: "read",
                  }),
                ),
          readPartition: (pstate, pk) =>
            allowedReads.has(pstate.name)
              ? readCommittedPartition(pstate, pk)
              : Effect.fail(
                  new OwnershipViolationError({
                    stageId: `command:${command.name}`,
                    targetName: pstate.name,
                    operation: "read",
                  }),
                ),
          emit: (depot, payload, commandId) =>
            Effect.gen(function* () {
              if (!allowedDepots.has(depot.name)) {
                return yield* Effect.fail(
                  new OwnershipViolationError({
                    stageId: `command:${command.name}`,
                    targetName: depot.name,
                    operation: "emitDepot",
                  }),
                )
              }
              const appended = yield* appendRaw(depot, payload, { commandId, timestamp: now })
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
  })

  // ── First-Class Query Topology Execution (Single Consistent Generation) ──

  const query: RamaRuntimeService["query"] = Effect.fn("Rama.query")(function* (
    topology,
    input,
    queryOptions,
  ) {
    if (queryOptions?.minOffset !== undefined) {
      yield* waitForOffset(queryOptions.minOffset)
    }
    const meta = yield* storage.getMeta()
    const allowedReads = new Set(topology.readPStates.map((p) => p.name))

    const assertReadable = (pstateName: string) =>
      allowedReads.has(pstateName)
        ? Effect.void
        : Effect.fail(
            new OwnershipViolationError({
              stageId: `query:${topology.name}`,
              targetName: pstateName,
              operation: "read",
            }),
          )

    return yield* topology.run({
      input,
      snapshotGeneration: meta.activeGeneration,
      read: (pstate, key) =>
        assertReadable(pstate.name).pipe(
          Effect.andThen(readCommittedEntry(pstate, key, meta.activeGeneration)),
        ),
      readPartition: (pstate, pk) =>
        assertReadable(pstate.name).pipe(
          Effect.andThen(readCommittedPartition(pstate, pk, meta.activeGeneration)),
        ),
      readAll: (pstate) =>
        assertReadable(pstate.name).pipe(
          Effect.andThen(readCommittedAll(pstate, meta.activeGeneration)),
        ),
      queryTable: (pstate, opts) =>
        assertReadable(pstate.name).pipe(
          Effect.andThen(queryCommittedTable(pstate, opts, meta.activeGeneration)),
        ),
    })
  })

  // ── Transactional Outbox -> Effect WorkflowEngine Dispatcher ──

  const dispatchWorkflows: RamaRuntimeService["dispatchWorkflows"] = Effect.fn(
    "Rama.dispatchWorkflows",
  )(function* () {
    const pending = yield* storage.listPendingOutboxWorkflows()
    let attempted = 0
    let completed = 0
    let failed = 0

    for (const intent of pending) {
      const task = module.workflowTasksByName.get(intent.workflowName)
      if (task === undefined) {
        yield* storage.markOutboxFailed(
          intent.idempotencyKey,
          `Unknown workflow task "${intent.workflowName}"`,
          true,
        )
        failed += 1
        continue
      }

      attempted += 1
      const parentTrace = parseTraceParent(intent.traceParent)
      const execEffect =
        parentTrace !== null
          ? task
              .executeFromJson(intent.payloadJson, intent.idempotencyKey)
              .pipe(
                Effect.withParentSpan(
                  Tracer.externalSpan({
                    traceId: parentTrace.traceId,
                    spanId: parentTrace.spanId,
                    sampled: parentTrace.sampled,
                  }),
                ),
              )
          : task.executeFromJson(intent.payloadJson, intent.idempotencyKey)

      const exit = yield* Effect.exit(execEffect)
      if (exit._tag === "Success") {
        yield* storage.markOutboxCompleted(intent.idempotencyKey)
        completed += 1
      } else {
        const message = Cause.pretty(exit.cause)
        yield* storage.markOutboxFailed(intent.idempotencyKey, message, false)
        failed += 1
      }
    }

    return { attempted, completed, failed } satisfies WorkflowDispatchResult
  })

  // ── Non-Blocking Disk-Backed Selective / Pure-View / Full Shadow Rebuild ──

  const rebuild: RamaRuntimeService["rebuild"] = Effect.fn("Rama.rebuild")(function* (
    rebuildOptions: RebuildOptions = {},
  ) {
    const batchSize = rebuildOptions.batchSize ?? defaultBatchSize
    const keepPreviousGeneration = rebuildOptions.keepPreviousGeneration ?? true

    const targetStages =
      rebuildOptions.targetStageIds !== undefined && rebuildOptions.targetStageIds.length > 0
        ? module.graph.downstreamClosure(rebuildOptions.targetStageIds)
        : module.graph.topologicalOrder

    const targetStageSet = new Set(targetStages)
    const isFullRebuild = targetStageSet.size === module.graph.topologicalOrder.length
    const isPureViewOnly =
      targetStages.length > 0 &&
      targetStages.every((id) => module.stagesById.get(id)?.kind === "view")

    const rebuiltPStates = new Set<string>()
    const subscribedDepots = new Set<string>()
    for (const stageId of targetStages) {
      const stage = module.stagesById.get(stageId)
      if (stage === undefined) continue
      for (const p of stage.outputPStates) rebuiltPStates.add(p.name)
      for (const d of stage.inputDepots) subscribedDepots.add(d.name)
    }

    // Phase 1: Capture baseline & allocate shadow generation on disk (non-blocking for live traffic!)
    const initialSnap = yield* storage.readCommittedSnapshot()
    let watermark = initialSnap.committedOffset
    const shadowGen = yield* storage.beginShadowGeneration(
      isFullRebuild ? undefined : { rebuildPStateNames: rebuiltPStates },
    )

    let depotRecordsReplayed = 0

    if (isPureViewOnly) {
      // Zero-replay pure view recomputation directly from active upstream PStates!
      const { mutations } = yield* runStagesOverOverlay({
        rawRecords: [],
        batchToOffset: watermark,
        activeStageIds: targetStageSet,
        seedAllActiveStages: true,
        baseGeneration: shadowGen,
        suppressWorkflows: true,
      })
      if (mutations.length > 0) {
        yield* storage.writeShadowChunk({ generation: shadowGen, mutations })
      }
    } else {
      // Gap-safe bounded chunked replay directly into shadowGen on disk!
      let cursor = asDepotOffset(0)
      const depotFilter = isFullRebuild ? undefined : [...subscribedDepots]
      while (cursor < watermark) {
        const chunk = yield* storage.readDepotRange({
          afterOffset: cursor,
          limit: batchSize,
          maxOffset: watermark,
          ...(depotFilter !== undefined && depotFilter.length > 0
            ? { depotNames: depotFilter }
            : {}),
        })
        if (chunk.length === 0) break

        depotRecordsReplayed += chunk.length
        const last = chunk[chunk.length - 1]!
        const { mutations } = yield* runStagesOverOverlay({
          rawRecords: chunk,
          batchToOffset: last.offset,
          activeStageIds: targetStageSet,
          seedAllActiveStages: false,
          baseGeneration: shadowGen,
          suppressWorkflows: true,
        })
        if (mutations.length > 0) {
          yield* storage.writeShadowChunk({ generation: shadowGen, mutations })
        }
        cursor = last.offset
      }
    }

    // Phase 2 & 3: Acquire microbatchGate briefly for final delta catch-up + atomic generation swap!
    const swapResult = yield* microbatchGate.withPermits(1)(
      Effect.gen(function* () {
        const beforeSwapSnap = yield* storage.readCommittedSnapshot()
        const targetOffset = beforeSwapSnap.committedOffset

        // Catch up any delta committed while Phase 1 ran off-lock.
        if (targetOffset > watermark) {
          if (isPureViewOnly) {
            // Re-run pure views if upstream changed during Phase 1
            const { mutations } = yield* runStagesOverOverlay({
              rawRecords: [],
              batchToOffset: targetOffset,
              activeStageIds: targetStageSet,
              seedAllActiveStages: true,
              baseGeneration: shadowGen,
              suppressWorkflows: true,
            })
            if (mutations.length > 0) {
              yield* storage.writeShadowChunk({ generation: shadowGen, mutations })
            }
          } else {
            let deltaCursor = watermark
            while (deltaCursor < targetOffset) {
              const chunk = yield* storage.readDepotRange({
                afterOffset: deltaCursor,
                limit: batchSize,
                maxOffset: targetOffset,
              })
              if (chunk.length === 0) break
              depotRecordsReplayed += chunk.length
              const last = chunk[chunk.length - 1]!
              const { mutations } = yield* runStagesOverOverlay({
                rawRecords: chunk,
                batchToOffset: last.offset,
                activeStageIds: targetStageSet,
                seedAllActiveStages: false,
                baseGeneration: shadowGen,
                suppressWorkflows: true,
              })
              if (mutations.length > 0) {
                yield* storage.writeShadowChunk({ generation: shadowGen, mutations })
              }
              deltaCursor = last.offset
            }
          }
          watermark = targetOffset
        }

        const newGen = yield* storage.swapActiveGeneration({
          shadowGeneration: shadowGen,
          targetOffset,
          keepPreviousGeneration,
        })
        const afterSwapSnap = yield* storage.readCommittedSnapshot()
        const matchesPreviousSnapshot = snapshotsEqual(beforeSwapSnap, afterSwapSnap)

        // Notify watchers of any KV keys whose value changed across the generation swap!
        for (const pstateName of rebuiltPStates) {
          const prevMap = beforeSwapSnap.pstates.get(pstateName) ?? new Map<string, string>()
          const nextMap = afterSwapSnap.pstates.get(pstateName) ?? new Map<string, string>()
          const keys = new Set([...prevMap.keys(), ...nextMap.keys()])
          for (const key of keys) {
            if (key.includes(SUBKEY_SEPARATOR)) continue
            if (prevMap.get(key) !== nextMap.get(key)) {
              const evt: PStateChangeEvent = {
                offset: targetOffset,
                generation: newGen,
                pstateName,
                key,
                kind: "rebuild",
                valueJson: nextMap.get(key),
              }
              yield* PubSub.publish(changePubSub, evt)
            }
          }
        }

        return {
          targetOffset,
          generation: newGen,
          previousGeneration: afterSwapSnap.previousGeneration,
          matchesPreviousSnapshot,
        }
      }),
    )

    return {
      ...swapResult,
      mode: isPureViewOnly
        ? "pure_view_zero_replay"
        : isFullRebuild
          ? "full_depot_replay"
          : "selective_depot_replay",
      rebuiltStages: targetStages,
      depotRecordsReplayed,
    } satisfies RebuildResult
  })

  // ── Optional Scoped Background Group-Commit Processor ──

  if (options.backgroundProcessor !== undefined) {
    const bgBatchSize = options.backgroundProcessor.maxBatchSize ?? defaultBatchSize
    const interval = Duration.millis(options.backgroundProcessor.flushIntervalMs)
    yield* processMicrobatch(bgBatchSize).pipe(
      Effect.catch(() => Effect.void),
      Effect.repeat(Schedule.spaced(interval)),
      Effect.forkScoped,
    )
  }

  // ── Public Service Implementation ──

  return {
    module,
    storage,
    committedOffsetRef,
    append,
    processMicrobatch,
    drain,
    dispatchWorkflows,
    runGuardedCommand,
    query,

    read: (pstate, key, readOptions) =>
      Effect.gen(function* () {
        if (readOptions?.minOffset !== undefined) yield* waitForOffset(readOptions.minOffset)
        return yield* readCommittedEntry(pstate, key)
      }),

    readAll: (pstate, readOptions) =>
      Effect.gen(function* () {
        if (readOptions?.minOffset !== undefined) yield* waitForOffset(readOptions.minOffset)
        return yield* readCommittedAll(pstate)
      }),

    readSubkey: (pstate, pk, sk, readOptions) =>
      Effect.gen(function* () {
        if (readOptions?.minOffset !== undefined) yield* waitForOffset(readOptions.minOffset)
        return yield* readCommittedSubkey(pstate, pk, sk)
      }),

    readPartition: (pstate, pk, readOptions) =>
      Effect.gen(function* () {
        if (readOptions?.minOffset !== undefined) yield* waitForOffset(readOptions.minOffset)
        return yield* readCommittedPartition(pstate, pk)
      }),

    select: (pstate, key, path, readOptions) =>
      Effect.gen(function* () {
        if (readOptions?.minOffset !== undefined) yield* waitForOffset(readOptions.minOffset)
        const entry = yield* readCommittedEntry(pstate, key)
        if (Option.isNone(entry)) return []
        return path.select(entry.value)
      }),

    selectSubindex: (pstate, pk, path, readOptions) =>
      Effect.gen(function* () {
        if (readOptions?.minOffset !== undefined) yield* waitForOffset(readOptions.minOffset)
        if (path._tag === "SingleSubkey") {
          const entry = yield* readCommittedSubkey(pstate, pk, path.subKey)
          if (Option.isNone(entry)) return []
          return path.valuePath.select(entry.value)
        }
        const partition = yield* readCommittedPartition(pstate, pk)
        const out: any[] = []
        for (const [sk, val] of partition) {
          if (path.subKeyPredicate !== undefined && !path.subKeyPredicate(sk)) continue
          for (const focus of path.valuePath.select(val)) out.push(focus)
        }
        return out
      }),

    queryTable: (pstate, queryOptions) =>
      Effect.gen(function* () {
        if (queryOptions?.minOffset !== undefined) yield* waitForOffset(queryOptions.minOffset)
        return yield* queryCommittedTable(pstate, queryOptions)
      }),

    watch: (pstate, key) =>
      Stream.fromPubSub(changePubSub).pipe(
        Stream.filter((evt) => evt.pstateName === pstate.name && evt.key === key),
        Stream.mapEffect((evt) =>
          evt.valueJson === undefined
            ? Effect.succeed({
                offset: evt.offset,
                generation: evt.generation,
                kind: evt.kind,
                current: Option.none<any>(),
              })
            : decodePStateValue(pstate.name, pstate.valueSchema, evt.valueJson).pipe(
                Effect.map((decoded) => ({
                  offset: evt.offset,
                  generation: evt.generation,
                  kind: evt.kind,
                  current: Option.some(decoded),
                })),
              ),
        ),
      ),

    waitForOffset,
    rebuild,
    rollbackGeneration: () => storage.rollbackGeneration(),
    snapshot: () => storage.readCommittedSnapshot(),
  }
})

export const makeRamaRuntimeLayer = (
  module: ValidatedRamaModule,
  options: RamaRuntimeOptions = {},
): Layer.Layer<RamaRuntime, StorageFaultError, RamaStorage> =>
  Layer.effect(
    RamaRuntime,
    Effect.gen(function* () {
      const storage = yield* RamaStorage
      return yield* makeRamaRuntime(module, storage, options)
    }),
  )
