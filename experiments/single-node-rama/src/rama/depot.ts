import { type DateTime, Effect, Schema } from "effect"

import { CodecError, type DepotOffset } from "./errors.js"

/**
 * Rama-aligned durability/linearizability ack levels:
 * - `"appendAck"`: durable in the append-only depot (may trail projections)
 * - `"ack"`: durably appended AND projected into committed PStates (read-your-writes)
 */
export type AckLevel = "appendAck" | "ack"

export interface TraceContext {
  readonly traceId: string
  readonly spanId: string
  readonly sampled: boolean
}

export interface DepotRef {
  readonly _tag: "Depot"
  readonly name: string
  readonly currentVersion: number
  readonly description?: string
  readonly schema: Schema.Top
  readonly decodeJsonEffect: (
    json: string,
    schemaVersion?: number,
  ) => Effect.Effect<unknown, CodecError>
}

export interface Depot<Name extends string = string, A = unknown, E = unknown> extends DepotRef {
  readonly _tag: "Depot"
  readonly name: Name
  readonly currentVersion: number
  readonly schema: Schema.Codec<A, E, never, never>
  readonly encodeJsonEffect: (value: A) => Effect.Effect<string, CodecError>
  readonly decodeJsonEffect: (
    json: string,
    schemaVersion?: number,
  ) => Effect.Effect<A, CodecError>
}

export type DepotValue<D> = D extends Depot<string, infer A, unknown> ? A : never

export interface DepotRecord<A = unknown> {
  readonly offset: DepotOffset
  readonly depot: string
  readonly schemaVersion: number
  readonly commandId: string
  readonly payload: A
  readonly appendedAt: DateTime.Utc
  readonly traceContext: TraceContext | null
}

/**
 * Deterministic key-sorted JSON serialization so CommandId idempotency checks
 * never reject retries solely due to object property insertion order.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalJson(entryValue)}`).join(",")}}`
}

export function encodeDepotPayload<Name extends string, A, E>(
  depotName: Name,
  schema: Schema.Codec<A, E, never, never>,
  value: A,
): Effect.Effect<string, CodecError> {
  return Schema.encodeEffect(schema)(value).pipe(
    Effect.map((encoded) => canonicalJson(encoded)),
    Effect.mapError(
      (cause) =>
        new CodecError({
          target: `depot:${depotName}`,
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    ),
  )
}

export function decodeDepotPayload<Name extends string, A, E>(
  depotName: Name,
  schema: Schema.Codec<A, E, never, never>,
  json: string,
): Effect.Effect<A, CodecError> {
  const fromJson = Schema.fromJsonString(schema)
  return Schema.decodeUnknownEffect(fromJson)(json).pipe(
    Effect.mapError(
      (cause) =>
        new CodecError({
          target: `depot:${depotName}`,
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    ),
  )
}

export function defineDepot<Name extends string, A, E>(
  name: Name,
  schema: Schema.Codec<A, E, never, never>,
  options?: { readonly description?: string },
): Depot<Name, A, E> {
  return {
    _tag: "Depot",
    name,
    currentVersion: 1,
    ...(options?.description !== undefined ? { description: options.description } : {}),
    schema,
    encodeJsonEffect: (value) => encodeDepotPayload(name, schema, value),
    decodeJsonEffect: (json) => decodeDepotPayload(name, schema, json),
  }
}

/**
 * Versioned Depot with explicit Effect Schema upcasters for historical event evolution.
 * Writes always validate and serialize against `currentVersion`.
 * Reads/replays lazily decode historical rows through `upcasters[row.schemaVersion]` -> `current`.
 */
export function defineVersionedDepot<Name extends string, A, E>(
  name: Name,
  options: {
    readonly currentVersion: number
    readonly current: Schema.Codec<A, E, never, never>
    /**
     * Map of historical schemaVersion -> Schema codec decoding that version's JSON shape directly into `A`.
     * Typically built with `OldSchema.pipe(Schema.decodeTo(CurrentSchema, ...))`.
     */
    readonly upcasters: Readonly<Record<number, Schema.Codec<A, unknown, never, never>>>
    readonly description?: string
  },
): Depot<Name, A, E> {
  return {
    _tag: "Depot",
    name,
    currentVersion: options.currentVersion,
    ...(options.description !== undefined ? { description: options.description } : {}),
    schema: options.current,
    encodeJsonEffect: (value) => encodeDepotPayload(name, options.current, value),
    decodeJsonEffect: (json, schemaVersion = options.currentVersion) => {
      if (schemaVersion === options.currentVersion) {
        return decodeDepotPayload(name, options.current, json)
      }
      const upcaster = options.upcasters[schemaVersion]
      if (upcaster === undefined) {
        return Effect.fail(
          new CodecError({
            target: `depot:${name}@v${schemaVersion}`,
            message: `No upcaster registered for schemaVersion=${schemaVersion} (current=${options.currentVersion})`,
          }),
        )
      }
      return decodeDepotPayload(`${name}@v${schemaVersion}` as Name, upcaster, json)
    },
  }
}
