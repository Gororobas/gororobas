import { Schema } from "effect"

// ─── Branded Engine Primitives ────────────────────────────────────────────────

export const DepotOffset = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand("DepotOffset"),
)
export type DepotOffset = typeof DepotOffset.Type

export const Generation = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("Generation"),
)
export type Generation = typeof Generation.Type

export const TopologyName = Schema.NonEmptyString.pipe(Schema.brand("TopologyName"))
export type TopologyName = typeof TopologyName.Type

export const asDepotOffset = (n: number): DepotOffset => n as DepotOffset
export const asGeneration = (n: number): Generation => n as Generation

// ─── Serializable Schema.TaggedError Hierarchy ────────────────────────────────

export class CommandIdConflictError extends Schema.TaggedError<CommandIdConflictError>()(
  "CommandIdConflictError",
  {
    depot: Schema.String,
    commandId: Schema.String,
    existingOffset: Schema.Int,
  },
) {}

export class GraphValidationError extends Schema.TaggedError<GraphValidationError>()(
  "GraphValidationError",
  {
    errors: Schema.Array(Schema.String),
  },
) {}

export class OwnershipViolationError extends Schema.TaggedError<OwnershipViolationError>()(
  "OwnershipViolationError",
  {
    stageId: Schema.String,
    targetName: Schema.String,
    operation: Schema.Literals(["read", "write", "remove", "emitDepot", "enqueueWorkflow"]),
  },
) {}

export class CodecError extends Schema.TaggedError<CodecError>()("CodecError", {
  target: Schema.String,
  message: Schema.String,
}) {}

export class StorageFaultError extends Schema.TaggedError<StorageFaultError>()("StorageFaultError", {
  operation: Schema.String,
  message: Schema.String,
}) {}

export class CommandRejectedError extends Schema.TaggedError<CommandRejectedError>()(
  "CommandRejectedError",
  {
    commandName: Schema.String,
    reason: Schema.String,
  },
) {}

export class OffsetOutOfRangeError extends Schema.TaggedError<OffsetOutOfRangeError>()(
  "OffsetOutOfRangeError",
  {
    expectedOffset: Schema.Int,
    actualOffset: Schema.Int,
  },
) {}

export class UnknownDepotError extends Schema.TaggedError<UnknownDepotError>()("UnknownDepotError", {
  depot: Schema.String,
  offset: Schema.Int,
}) {}

export class WorkflowDispatchError extends Schema.TaggedError<WorkflowDispatchError>()(
  "WorkflowDispatchError",
  {
    workflowName: Schema.String,
    idempotencyKey: Schema.String,
    message: Schema.String,
  },
) {}

export class TransientWorkflowError extends Schema.TaggedError<TransientWorkflowError>()(
  "TransientWorkflowError",
  {
    workflowName: Schema.String,
    message: Schema.String,
  },
) {}

export class PermanentWorkflowError extends Schema.TaggedError<PermanentWorkflowError>()(
  "PermanentWorkflowError",
  {
    workflowName: Schema.String,
    message: Schema.String,
  },
) {}

export type StageError = OwnershipViolationError | StorageFaultError | CodecError

export type RamaError =
  | CommandIdConflictError
  | GraphValidationError
  | OwnershipViolationError
  | CodecError
  | StorageFaultError
  | CommandRejectedError
  | OffsetOutOfRangeError
  | UnknownDepotError
  | WorkflowDispatchError
  | TransientWorkflowError
  | PermanentWorkflowError
