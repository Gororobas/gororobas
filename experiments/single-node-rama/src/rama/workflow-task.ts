import { Effect, Schema } from "effect"
import type { Workflow, WorkflowEngine } from "effect/workflow"

import type { DepotRef } from "./depot.js"
import { CodecError, WorkflowDispatchError } from "./errors.js"
import type { PStateRef } from "./pstate.js"

/**
 * Bridges a Rama microbatch stage's transactional outbox intent to an Effect `Workflow`.
 *
 * Inside a microbatch, stages ONLY stage a serialized outbox intent (atomically committed
 * alongside PStates and checkpoint offset, and strictly suppressed during rebuilds).
 * Outside the microbatch transaction, the dispatcher submits each committed intent to
 * `WorkflowEngine` using the intent's deterministic `idempotencyKey`.
 */
export interface WorkflowTaskRef {
  readonly _tag: "WorkflowTask"
  readonly name: string
  readonly workflowTag: string
  readonly readPStates: readonly PStateRef[]
  readonly emitDepots: readonly DepotRef[]
  readonly payloadSchema: Schema.Top
  readonly description?: string
  readonly executeFromJson: (
    payloadJson: string,
    idempotencyKey: string,
  ) => Effect.Effect<void, CodecError | WorkflowDispatchError, WorkflowEngine.WorkflowEngine>
}

export interface WorkflowTaskDefinition<
  Name extends string,
  PayloadSchema extends Workflow.AnyStructSchema & { readonly EncodingServices: never },
  Success extends Schema.Top & { readonly DecodingServices: never },
  Error extends Schema.Top & { readonly DecodingServices: never },
> extends WorkflowTaskRef {
  readonly name: Name
  readonly workflow: Workflow.Workflow<string, PayloadSchema, Success, Error>
  readonly payloadSchema: PayloadSchema
  readonly encodePayloadJson: (
    payload: PayloadSchema["Type"],
  ) => Effect.Effect<string, CodecError>
}

export function defineWorkflowTask<
  Name extends string,
  PayloadSchema extends Workflow.AnyStructSchema & { readonly EncodingServices: never },
  Success extends Schema.Top & { readonly DecodingServices: never },
  Error extends Schema.Top & { readonly DecodingServices: never },
>(options: {
  readonly name: Name
  readonly workflow: Workflow.Workflow<string, PayloadSchema, Success, Error>
  readonly readPStates: readonly PStateRef[]
  readonly emitDepots: readonly DepotRef[]
  readonly description?: string
}): WorkflowTaskDefinition<Name, PayloadSchema, Success, Error> {
  const fromJson = Schema.fromJsonString(
    options.workflow.payloadSchema as unknown as Schema.Codec<
      PayloadSchema["Type"],
      unknown,
      never,
      never
    >,
  )

  return {
    _tag: "WorkflowTask",
    name: options.name,
    workflowTag: options.workflow._tag,
    workflow: options.workflow,
    payloadSchema: options.workflow.payloadSchema,
    readPStates: options.readPStates,
    emitDepots: options.emitDepots,
    ...(options.description !== undefined ? { description: options.description } : {}),
    encodePayloadJson: (payload) =>
      Schema.encodeEffect(fromJson)(payload).pipe(
        Effect.mapError(
          (cause) =>
            new CodecError({
              target: `workflowTask:${options.name}`,
              message: cause instanceof Error ? cause.message : String(cause),
            }),
        ),
      ),
    executeFromJson: (payloadJson, idempotencyKey) =>
      Effect.gen(function* () {
        const decoded = yield* Schema.decodeUnknownEffect(fromJson)(payloadJson).pipe(
          Effect.mapError(
            (cause) =>
              new CodecError({
                target: `workflowTask:${options.name}`,
                message: cause instanceof Error ? cause.message : String(cause),
              }),
          ),
        )
        yield* options.workflow.execute(decoded).pipe(
          Effect.asVoid,
          Effect.mapError(
            (cause) =>
              new WorkflowDispatchError({
                workflowName: options.name,
                idempotencyKey,
                message: cause instanceof Error ? cause.message : String(cause),
              }),
          ),
        )
      }),
  }
}
