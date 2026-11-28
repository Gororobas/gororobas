import { Schema } from "effect"

import { canonicalJson } from "./depot.js"
import { CodecError } from "./errors.js"

export interface PStateRef {
  readonly _tag: "PState"
  readonly name: string
  readonly visibility: "public" | "internal"
}

export interface PState<
  Name extends string = string,
  K extends string = string,
  V = unknown,
  VE = unknown,
> extends PStateRef {
  readonly _tag: "PState"
  readonly name: Name
  readonly keySchema: Schema.Codec<K, string, never, never>
  readonly valueSchema: Schema.Codec<V, VE, never, never>
  /** Internal PStates hold reverse indexes or raw evidence private to the topology. */
  readonly visibility: "public" | "internal"
}

export type PStateKey<P> = P extends PState<string, infer K, unknown, unknown> ? K : never
export type PStateValue<P> = P extends PState<string, string, infer V, unknown> ? V : never

export function definePState<Name extends string, K extends string, V, VE>(
  name: Name,
  options: {
    readonly keySchema: Schema.Codec<K, string, never, never>
    readonly valueSchema: Schema.Codec<V, VE, never, never>
    readonly visibility?: "public" | "internal"
  },
): PState<Name, K, V, VE> {
  return {
    _tag: "PState",
    name,
    keySchema: options.keySchema,
    valueSchema: options.valueSchema,
    visibility: options.visibility ?? "public",
  }
}

export function encodePStateValue<Name extends string, K extends string, V, VE>(
  pstate: PState<Name, K, V, VE>,
  value: V,
): string {
  try {
    const encoded = Schema.encodeSync(pstate.valueSchema)(value)
    return canonicalJson(encoded)
  } catch (cause) {
    throw new CodecError({
      target: `pstate:${pstate.name}`,
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

export function decodePStateValue<Name extends string, K extends string, V, VE>(
  pstate: PState<Name, K, V, VE>,
  json: string,
): V {
  try {
    const parsed: unknown = JSON.parse(json)
    return Schema.decodeUnknownSync(pstate.valueSchema)(parsed)
  } catch (cause) {
    throw new CodecError({
      target: `pstate:${pstate.name}`,
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

export function decodePStateKey<Name extends string, K extends string, V, VE>(
  pstate: PState<Name, K, V, VE>,
  rawKey: string,
): K {
  try {
    return Schema.decodeUnknownSync(pstate.keySchema)(rawKey)
  } catch (cause) {
    throw new CodecError({
      target: `pstate:${pstate.name}:key`,
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

/**
 * Composable Rama-inspired Path navigators (Specter-style traversals/lenses)
 * for selecting and immutably transforming nested PState values.
 */
export interface PathNavigator<Root, Focus> {
  readonly select: (root: Root) => readonly Focus[]
  readonly transform: (root: Root, fn: (focus: Focus) => Focus) => Root
}

export const Path = {
  identity<A>(): PathNavigator<A, A> {
    return {
      select: (root) => [root],
      transform: (root, fn) => fn(root),
    }
  },

  field<Obj extends Record<string, unknown>, Key extends keyof Obj>(
    key: Key,
  ): PathNavigator<Obj, Obj[Key]> {
    return {
      select: (root) => [root[key]],
      transform: (root, fn) => {
        const current = root[key]
        const next = fn(current)
        if (Object.is(current, next)) return root
        return { ...root, [key]: next }
      },
    }
  },

  recordKey<V>(key: string): PathNavigator<Readonly<Record<string, V>>, V | undefined> {
    return {
      select: (root) => [root[key]],
      transform: (root, fn) => {
        const current = root[key]
        const next = fn(current)
        if (Object.is(current, next)) return root
        if (next === undefined) {
          const copy: Record<string, V> = {}
          for (const [existingKey, existingValue] of Object.entries(root)) {
            if (existingKey !== key) copy[existingKey] = existingValue
          }
          return copy
        }
        return { ...root, [key]: next }
      },
    }
  },

  arrayAll<A>(): PathNavigator<readonly A[], A> {
    return {
      select: (root) => root,
      transform: (root, fn) => root.map(fn),
    }
  },

  where<A>(predicate: (item: A) => boolean): PathNavigator<readonly A[], A> {
    return {
      select: (root) => root.filter(predicate),
      transform: (root, fn) => root.map((item) => (predicate(item) ? fn(item) : item)),
    }
  },

  compose<A, B, C>(
    outer: PathNavigator<A, B>,
    inner: PathNavigator<B, C>,
  ): PathNavigator<A, C> {
    return {
      select: (root) => outer.select(root).flatMap((mid) => inner.select(mid)),
      transform: (root, fn) => outer.transform(root, (mid) => inner.transform(mid, fn)),
    }
  },
} as const
