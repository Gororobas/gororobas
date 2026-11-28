import { Data } from "effect"

export class CommandIdConflictError extends Data.TaggedError("CommandIdConflictError")<{
  readonly depot: string
  readonly commandId: string
  readonly existingOffset: number
}> {}

export class GraphValidationError extends Data.TaggedError("GraphValidationError")<{
  readonly errors: readonly string[]
}> {}

export class OwnershipViolationError extends Data.TaggedError("OwnershipViolationError")<{
  readonly transformationId: string
  readonly pstateName: string
  readonly operation: "write" | "remove" | "read"
}> {}

export class CodecError extends Data.TaggedError("CodecError")<{
  readonly target: string
  readonly message: string
}> {}

export class StorageFaultError extends Data.TaggedError("StorageFaultError")<{
  readonly operation: string
  readonly message: string
}> {}

export class CommandRejectedError extends Data.TaggedError("CommandRejectedError")<{
  readonly commandName: string
  readonly reason: string
}> {}

export class OffsetOutOfRangeError extends Data.TaggedError("OffsetOutOfRangeError")<{
  readonly expectedOffset: number
  readonly actualOffset: number
}> {}

export type RamaError =
  | CommandIdConflictError
  | GraphValidationError
  | OwnershipViolationError
  | CodecError
  | StorageFaultError
  | CommandRejectedError
  | OffsetOutOfRangeError
