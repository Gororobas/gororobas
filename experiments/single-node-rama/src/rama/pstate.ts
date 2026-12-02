import { Effect, Schema } from "effect"

import { canonicalJson } from "./depot.js"
import { CodecError } from "./errors.js"

// ─── PState Reference Hierarchy (KV, Subindexed B-Tree, Structured SQL Table) ─

export type PStateKind = "kv" | "subindexed" | "table"

export interface PStateRef {
  readonly _tag: "PState"
  readonly kind: PStateKind
  readonly name: string
  readonly visibility: "public" | "internal"
  readonly description?: string
  readonly valueSchema: Schema.Top
}

export interface KeyValuePState<
  Name extends string = string,
  K extends string = string,
  V = unknown,
  VE = unknown,
> extends PStateRef {
  readonly _tag: "PState"
  readonly kind: "kv"
  readonly name: Name
  readonly keySchema: Schema.Codec<K, string, never, never>
  readonly valueSchema: Schema.Codec<V, VE, never, never>
  readonly visibility: "public" | "internal"
}

/**
 * Rama-inspired subindexed PState: compound `(partitionKey, subKey) -> value`.
 * Backed by `(topology_name, generation, pstate_name, partition_key, sub_key)` B-tree rows,
 * enabling O(log N) single-subkey upserts/deletes and O(partition_size) prefix range scans
 * without ever deserializing or rewriting an entire JSON array.
 */
export interface SubindexedPState<
  Name extends string = string,
  PK extends string = string,
  SK extends string = string,
  V = unknown,
  VE = unknown,
> extends PStateRef {
  readonly _tag: "PState"
  readonly kind: "subindexed"
  readonly name: Name
  readonly partitionKeySchema: Schema.Codec<PK, string, never, never>
  readonly subKeySchema: Schema.Codec<SK, string, never, never>
  readonly valueSchema: Schema.Codec<V, VE, never, never>
  readonly visibility: "public" | "internal"
}

export interface TableColumnIndex {
  readonly name: string
  readonly columns: readonly string[]
}

/**
 * Structured SQLite/Turso Table PState for queryable, paginated, sortable, or FTS/vector projections
 * (e.g., ModerationQueue, article search index).
 * Each row carries a primary key plus structured indexed columns and a typed JSON payload,
 * written exclusively by its single owning stage inside the atomic microbatch transaction.
 */
export interface TablePState<
  Name extends string = string,
  K extends string = string,
  Row = unknown,
  RowE = unknown,
  IndexedCols extends Readonly<Record<string, string | number | null>> = Readonly<
    Record<string, string | number | null>
  >,
> extends PStateRef {
  readonly _tag: "PState"
  readonly kind: "table"
  readonly name: Name
  readonly tableName: string
  readonly keySchema: Schema.Codec<K, string, never, never>
  readonly valueSchema: Schema.Codec<Row, RowE, never, never>
  /** Maps a typed row to its structured sortable/filterable columns (e.g. priority, sort_key, category). */
  readonly extractColumns: (row: Row) => IndexedCols
  readonly visibility: "public" | "internal"
}

export type AnyPState =
  | KeyValuePState<any, any, any, any>
  | SubindexedPState<any, any, any, any, any>
  | TablePState<any, any, any, any, any>

export type PStateKey<P> =
  P extends KeyValuePState<string, infer K, unknown, unknown>
    ? K
    : P extends SubindexedPState<string, infer PK, string, unknown, unknown>
      ? PK
      : P extends TablePState<string, infer K, unknown, unknown, any>
        ? K
        : never

export type PStateSubKey<P> =
  P extends SubindexedPState<string, string, infer SK, unknown, unknown> ? SK : never

export type PStateValue<P> =
  P extends KeyValuePState<string, string, infer V, unknown>
    ? V
    : P extends SubindexedPState<string, string, string, infer V, unknown>
      ? V
      : P extends TablePState<string, string, infer V, unknown, any>
        ? V
        : never

export function defineKeyValuePState<Name extends string, K extends string, V, VE>(
  name: Name,
  options: {
    readonly keySchema: Schema.Codec<K, string, never, never>
    readonly valueSchema: Schema.Codec<V, VE, never, never>
    readonly visibility?: "public" | "internal"
    readonly description?: string
  },
): KeyValuePState<Name, K, V, VE> {
  return {
    _tag: "PState",
    kind: "kv",
    name,
    keySchema: options.keySchema,
    valueSchema: options.valueSchema,
    visibility: options.visibility ?? "public",
    ...(options.description !== undefined ? { description: options.description } : {}),
  }
}

/** Alias preserving concise naming for flat KV PStates. */
export const definePState = defineKeyValuePState

export function defineSubindexedPState<
  Name extends string,
  PK extends string,
  SK extends string,
  V,
  VE,
>(
  name: Name,
  options: {
    readonly partitionKeySchema: Schema.Codec<PK, string, never, never>
    readonly subKeySchema: Schema.Codec<SK, string, never, never>
    readonly valueSchema: Schema.Codec<V, VE, never, never>
    readonly visibility?: "public" | "internal"
    readonly description?: string
  },
): SubindexedPState<Name, PK, SK, V, VE> {
  return {
    _tag: "PState",
    kind: "subindexed",
    name,
    partitionKeySchema: options.partitionKeySchema,
    subKeySchema: options.subKeySchema,
    valueSchema: options.valueSchema,
    visibility: options.visibility ?? "public",
    ...(options.description !== undefined ? { description: options.description } : {}),
  }
}

export function defineTablePState<
  Name extends string,
  K extends string,
  Row,
  RowE,
  IndexedCols extends Readonly<Record<string, string | number | null>> = Readonly<
    Record<string, string | number | null>
  >,
>(
  name: Name,
  options: {
    readonly tableName: string
    readonly keySchema: Schema.Codec<K, string, never, never>
    readonly rowSchema: Schema.Codec<Row, RowE, never, never>
    readonly extractColumns: (row: Row) => IndexedCols
    readonly visibility?: "public" | "internal"
    readonly description?: string
  },
): TablePState<Name, K, Row, RowE, IndexedCols> {
  return {
    _tag: "PState",
    kind: "table",
    name,
    tableName: options.tableName,
    keySchema: options.keySchema,
    valueSchema: options.rowSchema,
    extractColumns: options.extractColumns,
    visibility: options.visibility ?? "public",
    ...(options.description !== undefined ? { description: options.description } : {}),
  }
}

// ─── Effectful PState Codecs (Zero Sync Throws) ───────────────────────────────

export function encodePStateValue<V, VE>(
  pstateName: string,
  valueSchema: Schema.Codec<V, VE, never, never>,
  value: V,
): Effect.Effect<string, CodecError> {
  return Schema.encodeEffect(valueSchema)(value).pipe(
    Effect.map((encoded) => canonicalJson(encoded)),
    Effect.mapError(
      (cause) =>
        new CodecError({
          target: `pstate:${pstateName}`,
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    ),
  )
}

export function decodePStateValue<V, VE>(
  pstateName: string,
  valueSchema: Schema.Codec<V, VE, never, never>,
  json: string,
): Effect.Effect<V, CodecError> {
  return Schema.decodeUnknownEffect(Schema.fromJsonString(valueSchema))(json).pipe(
    Effect.mapError(
      (cause) =>
        new CodecError({
          target: `pstate:${pstateName}`,
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    ),
  )
}

export function decodePStateKey<K extends string>(
  pstateName: string,
  keySchema: Schema.Codec<K, string, never, never>,
  rawKey: string,
): Effect.Effect<K, CodecError> {
  return Schema.decodeUnknownEffect(keySchema)(rawKey).pipe(
    Effect.mapError(
      (cause) =>
        new CodecError({
          target: `pstate:${pstateName}:key`,
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    ),
  )
}

// ─── Specter-Style Path Navigators (In-Value + Pushed-Down Subindex Paths) ────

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

  /** Rama Specter `keypath(k)`: navigates into a record key (may be undefined). */
  keypath<V>(key: string): PathNavigator<Readonly<Record<string, V>>, V | undefined> {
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

  /** Alias for `keypath`. */
  recordKey<V>(key: string): PathNavigator<Readonly<Record<string, V>>, V | undefined> {
    return Path.keypath<V>(key)
  },

  /** Rama Specter `mapVals()`: selects/transforms every value in a record in deterministic key order. */
  mapVals<V>(): PathNavigator<Readonly<Record<string, V>>, V> {
    return {
      select: (root) =>
        Object.keys(root)
          .sort()
          .map((k) => root[k]!),
      transform: (root, fn) => {
        let changed = false
        const copy: Record<string, V> = {}
        for (const key of Object.keys(root).sort()) {
          const prev = root[key]!
          const next = fn(prev)
          if (!Object.is(prev, next)) changed = true
          copy[key] = next
        }
        return changed ? copy : root
      },
    }
  },

  /** Rama Specter `nullToVal(defaultValue)`: coalesces null/undefined before transforming. */
  nullToVal<A>(defaultValue: A): PathNavigator<A | null | undefined, A> {
    return {
      select: (root) => [root ?? defaultValue],
      transform: (root, fn) => fn(root ?? defaultValue),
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

/**
 * Storage-pushed-down Specter navigator for SubindexedPStates.
 * `SubindexPath.subkey(sk)` hits ONLY the single `(pk, sk)` B-tree row in SQLite/Turso;
 * `SubindexPath.allSubkeys()` streams the `(pk, *)` prefix range.
 */
export type SubindexPath<SK extends string, V, Focus> =
  | {
      readonly _tag: "SingleSubkey"
      readonly subKey: SK
      readonly valuePath: PathNavigator<V, Focus>
    }
  | {
      readonly _tag: "AllSubkeys"
      readonly subKeyPredicate?: ((subKey: SK) => boolean) | undefined
      readonly valuePath: PathNavigator<V, Focus>
    }

export const SubindexPath = {
  subkey<SK extends string, V, Focus = V>(
    subKey: SK,
    valuePath: PathNavigator<V, Focus> = Path.identity<V>() as unknown as PathNavigator<V, Focus>,
  ): {
    readonly _tag: "SingleSubkey"
    readonly subKey: SK
    readonly valuePath: PathNavigator<V, Focus>
  } {
    return { _tag: "SingleSubkey", subKey, valuePath }
  },

  allSubkeys<SK extends string, V, Focus = V>(
    valuePath: PathNavigator<V, Focus> = Path.identity<V>() as unknown as PathNavigator<V, Focus>,
    subKeyPredicate?: (subKey: SK) => boolean,
  ): {
    readonly _tag: "AllSubkeys"
    readonly subKeyPredicate?: ((subKey: SK) => boolean) | undefined
    readonly valuePath: PathNavigator<V, Focus>
  } {
    return { _tag: "AllSubkeys", subKeyPredicate, valuePath }
  },
} as const
