import { Schema } from "effect"

import { CodecError } from "./errors.js"

export type AckLevel = "none" | "appendAck" | "ack"

export interface DepotRef {
  readonly _tag: "Depot"
  readonly name: string
  readonly decodeJson: (json: string) => unknown
}

export interface Depot<Name extends string = string, A = unknown, E = unknown> extends DepotRef {
  readonly _tag: "Depot"
  readonly name: Name
  readonly schema: Schema.Codec<A, E, never, never>
  readonly encodeJson: (value: A) => string
  readonly decodeJson: (json: string) => A
}

export type DepotValue<D> = D extends Depot<string, infer A, unknown> ? A : never

export interface DepotRecord<A = unknown> {
  readonly offset: number
  readonly depot: string
  readonly commandId: string
  readonly payload: A
  readonly appendedAtMs: number
}

export function defineDepot<Name extends string, A, E>(
  name: Name,
  schema: Schema.Codec<A, E, never, never>,
): Depot<Name, A, E> {
  const depot: Depot<Name, A, E> = {
    _tag: "Depot",
    name,
    schema,
    encodeJson: (value) => encodeDepotPayload(depot, value),
    decodeJson: (json) => decodeDepotPayload(depot, json),
  }
  return depot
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
  depot: Depot<Name, A, E>,
  value: A,
): string {
  try {
    const encoded = Schema.encodeSync(depot.schema)(value)
    return canonicalJson(encoded)
  } catch (cause) {
    throw new CodecError({
      target: `depot:${depot.name}`,
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

export function decodeDepotPayload<Name extends string, A, E>(
  depot: Depot<Name, A, E>,
  json: string,
): A {
  try {
    const parsed: unknown = JSON.parse(json)
    return Schema.decodeUnknownSync(depot.schema)(parsed)
  } catch (cause) {
    throw new CodecError({
      target: `depot:${depot.name}`,
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}
