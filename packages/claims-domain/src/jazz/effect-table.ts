import {
  Array as EffectArray,
  Effect,
  HashMap,
  Option,
  Predicate,
  Record,
  Schema,
  Stream,
} from "effect"
import type { JsonValue } from "jazz-tools"
import type { JazzDb, JazzError, JazzWriteRejected } from "jazz-tools/effect"

import { ArticleRegistryEntry, ProfileRecord } from "../articles.js"
import { ClaimAdded, ClaimContext, ClaimData, ClaimType } from "../claims.js"
import { ExternalDataObserved, ExternalObservationOutcome } from "../external-data.js"
import {
  ClaimId,
  EntityObservedId,
  ExternalObservationId,
  ExternalProvider,
  ProfileId,
  WikiArticleId,
} from "../ids.js"
import { NonEmptyTrimmedString, UtcTimestamp } from "../primitives.js"
import {
  app,
  type Article,
  type ArticleInsert,
  type ClaimEvent,
  type ClaimEventInsert,
  type ExternalDataObservation,
  type ExternalDataObservationInsert,
  type Profile,
  type ProfileInsert,
} from "./jazz.generated.js"

// oxlint-disable-next-line custom-lint-rules/no-schema-decode-unknown -- Schema.Json validates unknown encoded payloads before writing to Jazz JsonValue columns.
const decodeJsonValue = Schema.decodeUnknownEffect(Schema.Json)

const encodeClaimContext = Schema.OptionFromNullOr(ClaimContext)

const observationsWithCreatedAtQuery = app.externalDataObservations.select("*", "$createdAt")

export type ExternalDataObservationWithCreatedAt = typeof observationsWithCreatedAtQuery._rowType

const isPrimitiveJson = (value: Schema.Json): value is string | number | boolean =>
  Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)

const isJsonArray = (value: Schema.Json): value is ReadonlyArray<Schema.Json> =>
  EffectArray.isArray(value)

const toMutableJazzJson = (value: Schema.Json): JsonValue => {
  if (Predicate.isNull(value)) {
    return null
  }

  if (isPrimitiveJson(value)) {
    return value
  }

  if (isJsonArray(value)) {
    return EffectArray.map(value, toMutableJazzJson)
  }

  return Record.fromEntries(
    EffectArray.map(Record.toEntries(value), ([key, entry]) => [key, toMutableJazzJson(entry)]),
  )
}

export const decodeArticleEntry = Effect.fn("JazzEffectTable.decodeArticleEntry")(function* (
  row: Article,
) {
  // oxlint-disable-next-line custom-lint-rules/no-schema-decode-unknown -- Jazz columns use unbranded strings; validate against ArticleRegistryEntry at the read boundary.
  return yield* Schema.decodeUnknownEffect(ArticleRegistryEntry)({
    articleId: row.articleId,
    kind: row.kind,
    legacyHandle: row.legacyHandle,
    createdAt: row.createdAtMs,
  })
})

export const encodeArticleInsert = Effect.fn("JazzEffectTable.encodeArticleInsert")(function* (
  entry: ArticleRegistryEntry,
): Effect.fn.Return<ArticleInsert, Schema.SchemaError> {
  const encoded = yield* Schema.encodeEffect(ArticleRegistryEntry)(entry)

  return {
    articleId: encoded.articleId,
    kind: encoded.kind,
    legacyHandle: encoded.legacyHandle,
    createdAtMs: encoded.createdAt,
  }
})

export const decodeProfileRecord = Effect.fn("JazzEffectTable.decodeProfileRecord")(function* (
  row: Profile,
) {
  return yield* Schema.decodeEffect(ProfileRecord)({
    profileId: row.profileId,
    handle: row.handle,
    name: row.name,
    bio: row.bio,
    location: row.location,
    photoAssetId: row.photoAssetId,
  })
})

export const encodeProfileInsert = Effect.fn("JazzEffectTable.encodeProfileInsert")(function* (
  profile: ProfileRecord,
): Effect.fn.Return<ProfileInsert, Schema.SchemaError> {
  const encoded = yield* Schema.encodeEffect(ProfileRecord)(profile)

  return {
    profileId: encoded.profileId,
    handle: encoded.handle,
    name: encoded.name,
    bio: encoded.bio,
    location: encoded.location,
    photoAssetId: encoded.photoAssetId,
  }
})

const ClaimEventBoundary = Schema.Struct({
  claimId: ClaimId,
  articleId: WikiArticleId,
  claimType: ClaimType,
  authorProfileId: Schema.OptionFromNullOr(ProfileId),
  claimedAt: UtcTimestamp,
  context: Schema.OptionFromNullOr(ClaimContext),
  note: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  data: ClaimData,
})

const ExternalObservationBoundary = Schema.Struct({
  observationId: ExternalObservationId,
  articleId: WikiArticleId,
  provider: ExternalProvider,
  entityObservedId: EntityObservedId,
  observedAt: UtcTimestamp,
  outcome: ExternalObservationOutcome,
})

export const decodeClaimAdded = Effect.fn("JazzEffectTable.decodeClaimAdded")(function* (
  row: ClaimEvent,
) {
  // oxlint-disable-next-line custom-lint-rules/no-schema-decode-unknown -- Jazz stores claim payloads as JsonValue; validate against ClaimEventBoundary at the read boundary.
  const decoded = yield* Schema.decodeUnknownEffect(ClaimEventBoundary)({
    claimId: row.claimId,
    articleId: row.articleId,
    claimType: row.claimType,
    authorProfileId: row.authorProfileId,
    claimedAt: row.claimedAtMs,
    context: row.contextJson,
    note: row.note,
    data: row.dataJson,
  })

  return ClaimAdded.make(decoded)
})

export const encodeClaimEventInsert = Effect.fn("JazzEffectTable.encodeClaimEventInsert")(
  function* (claim: ClaimAdded): Effect.fn.Return<ClaimEventInsert, Schema.SchemaError> {
    const encodedContext = yield* Schema.encodeEffect(encodeClaimContext)(claim.context)
    const contextJson = Option.fromNullishOr(encodedContext)

    const encodedContextJson = yield* Option.match(contextJson, {
      onNone: () => Effect.succeed(Option.none<JsonValue>()),
      onSome: (value) =>
        decodeJsonValue(value).pipe(Effect.map((json) => Option.some(toMutableJazzJson(json)))),
    })

    const encodedData = yield* Schema.encodeEffect(ClaimData)(claim.data)
    const dataJson = toMutableJazzJson(yield* decodeJsonValue(encodedData))
    const encodedClaim = yield* Schema.encodeEffect(ClaimAdded)(claim)

    return {
      claimId: encodedClaim.claimId,
      articleId: encodedClaim.articleId,
      claimType: encodedClaim.claimType,
      authorProfileId: encodedClaim.authorProfileId,
      claimedAtMs: encodedClaim.claimedAt,
      contextJson: Option.getOrNull(encodedContextJson),
      note: encodedClaim.note,
      dataJson,
    }
  },
)

export const decodeExternalDataObserved = Effect.fn("JazzEffectTable.decodeExternalDataObserved")(
  function* (row: ExternalDataObservation) {
    // oxlint-disable-next-line custom-lint-rules/no-schema-decode-unknown -- Jazz stores observation outcomes as JsonValue; validate against ExternalObservationBoundary at the read boundary.
    const decoded = yield* Schema.decodeUnknownEffect(ExternalObservationBoundary)({
      observationId: row.observationId,
      articleId: row.articleId,
      provider: row.provider,
      entityObservedId: row.entityObservedId,
      observedAt: row.observedAtMs,
      outcome: row.outcomeJson,
    })

    return ExternalDataObserved.make(decoded)
  },
)

export const encodeExternalObservationInsert = Effect.fn(
  "JazzEffectTable.encodeExternalObservationInsert",
)(function* (
  observation: ExternalDataObserved,
): Effect.fn.Return<ExternalDataObservationInsert, Schema.SchemaError> {
  const encodedOutcome = yield* Schema.encodeEffect(ExternalObservationOutcome)(observation.outcome)

  const outcomeJson = toMutableJazzJson(yield* decodeJsonValue(encodedOutcome))
  const encoded = yield* Schema.encodeEffect(ExternalDataObserved)(observation)

  return {
    observationId: encoded.observationId,
    articleId: encoded.articleId,
    provider: encoded.provider,
    entityObservedId: encoded.entityObservedId,
    observedAtMs: encoded.observedAt,
    outcomeJson,
  }
})

const createdAtMillis = (row: ExternalDataObservationWithCreatedAt): number => {
  const createdAtOption = Option.fromNullishOr(row.$createdAt)

  return Option.match(createdAtOption, {
    onNone: () => row.observedAtMs,
    onSome: (created) => created.getTime(),
  })
}

const isObservationNewer = (
  candidate: ExternalDataObservationWithCreatedAt,
  current: ExternalDataObservationWithCreatedAt,
): boolean => {
  const candidateCreated = createdAtMillis(candidate)
  const currentCreated = createdAtMillis(current)

  if (candidateCreated !== currentCreated) {
    return candidateCreated > currentCreated
  }

  if (candidate.observedAtMs !== current.observedAtMs) {
    return candidate.observedAtMs > current.observedAtMs
  }

  return candidate.observationId > current.observationId
}

/**
 * Group external observations by entityObservedId and keep only the latest row by Jazz `$createdAt`.
 */
export const selectLatestObservationRowsByEntity = (
  rows: ReadonlyArray<ExternalDataObservationWithCreatedAt>,
): ReadonlyArray<ExternalDataObservationWithCreatedAt> => {
  const latestByEntity = EffectArray.reduce(
    rows,
    HashMap.empty<string, ExternalDataObservationWithCreatedAt>(),
    (acc, row) => {
      const existing = HashMap.get(acc, row.entityObservedId)

      return Option.match(existing, {
        onNone: () => HashMap.set(acc, row.entityObservedId, row),
        onSome: (current) =>
          isObservationNewer(row, current) ? HashMap.set(acc, row.entityObservedId, row) : acc,
      })
    },
  )

  return EffectArray.fromIterable(HashMap.values(latestByEntity))
}

const decodeConcurrency = 16

export const selectLatestObservationsByEntity = Effect.fn(
  "JazzEffectTable.selectLatestObservationsByEntity",
)(function* (rows: ReadonlyArray<ExternalDataObservationWithCreatedAt>) {
  const latestRows = selectLatestObservationRowsByEntity(rows)

  return yield* Effect.forEach(latestRows, (row) => decodeExternalDataObserved(row), {
    concurrency: decodeConcurrency,
  })
})

export const insertArticle = Effect.fn("JazzEffectTable.insertArticle")(function* (
  jazz: JazzDb,
  entry: ArticleRegistryEntry,
) {
  const insertData = yield* encodeArticleInsert(entry)
  const row = yield* jazz.insert(app.articles, insertData)

  return yield* decodeArticleEntry(row)
})

export const insertProfile = Effect.fn("JazzEffectTable.insertProfile")(function* (
  jazz: JazzDb,
  profile: ProfileRecord,
) {
  const insertData = yield* encodeProfileInsert(profile)
  const row = yield* jazz.insert(app.profiles, insertData)

  return yield* decodeProfileRecord(row)
})

export const insertClaimAdded = Effect.fn("JazzEffectTable.insertClaimAdded")(function* (
  jazz: JazzDb,
  claim: ClaimAdded,
) {
  const insertData = yield* encodeClaimEventInsert(claim)
  const row = yield* jazz.insert(app.claimEvents, insertData)

  return yield* decodeClaimAdded(row)
})

export const insertExternalObservation = Effect.fn("JazzEffectTable.insertExternalObservation")(
  function* (jazz: JazzDb, observation: ExternalDataObserved) {
    const insertData = yield* encodeExternalObservationInsert(observation)
    const row = yield* jazz.insert(app.externalDataObservations, insertData)

    return yield* decodeExternalDataObserved(row)
  },
)

export const queryArticles = Effect.fn("JazzEffectTable.queryArticles")(function* (jazz: JazzDb) {
  const rows = yield* jazz.all(app.articles)

  return yield* Effect.forEach(rows, (row) => decodeArticleEntry(row), {
    concurrency: decodeConcurrency,
  })
})

export const streamArticles = (
  jazz: JazzDb,
): Stream.Stream<ReadonlyArray<ArticleRegistryEntry>, JazzError | Schema.SchemaError> =>
  jazz.stream(app.articles).pipe(
    Stream.mapEffect((rows) =>
      Effect.forEach(rows, (row) => decodeArticleEntry(row), {
        concurrency: decodeConcurrency,
      }),
    ),
  )

export const queryProfiles = Effect.fn("JazzEffectTable.queryProfiles")(function* (jazz: JazzDb) {
  const rows = yield* jazz.all(app.profiles)

  return yield* Effect.forEach(rows, (row) => decodeProfileRecord(row), {
    concurrency: decodeConcurrency,
  })
})

export const streamProfiles = (
  jazz: JazzDb,
): Stream.Stream<ReadonlyArray<ProfileRecord>, JazzError | Schema.SchemaError> =>
  jazz.stream(app.profiles).pipe(
    Stream.mapEffect((rows) =>
      Effect.forEach(rows, (row) => decodeProfileRecord(row), {
        concurrency: decodeConcurrency,
      }),
    ),
  )

export const queryArticleClaims = Effect.fn("JazzEffectTable.queryArticleClaims")(function* (
  jazz: JazzDb,
  articleId: WikiArticleId,
) {
  const rows = yield* jazz.all(app.claimEvents.where({ articleId }).orderBy("$createdAt", "asc"))

  return yield* Effect.forEach(rows, (row) => decodeClaimAdded(row), {
    concurrency: decodeConcurrency,
  })
})

export const streamArticleClaims = (
  jazz: JazzDb,
  articleId: WikiArticleId,
): Stream.Stream<ReadonlyArray<ClaimAdded>, JazzError | Schema.SchemaError> =>
  jazz.stream(app.claimEvents.where({ articleId }).orderBy("$createdAt", "asc")).pipe(
    Stream.mapEffect((rows) =>
      Effect.forEach(rows, (row) => decodeClaimAdded(row), {
        concurrency: decodeConcurrency,
      }),
    ),
  )

export const queryAllClaims = Effect.fn("JazzEffectTable.queryAllClaims")(function* (jazz: JazzDb) {
  const rows = yield* jazz.all(app.claimEvents.orderBy("$createdAt", "asc"))

  return yield* Effect.forEach(rows, (row) => decodeClaimAdded(row), {
    concurrency: decodeConcurrency,
  })
})

export const streamAllClaims = (
  jazz: JazzDb,
): Stream.Stream<ReadonlyArray<ClaimAdded>, JazzError | Schema.SchemaError> =>
  jazz.stream(app.claimEvents.orderBy("$createdAt", "asc")).pipe(
    Stream.mapEffect((rows) =>
      Effect.forEach(rows, (row) => decodeClaimAdded(row), {
        concurrency: decodeConcurrency,
      }),
    ),
  )

export const queryLatestArticleObservations = Effect.fn(
  "JazzEffectTable.queryLatestArticleObservations",
)(function* (jazz: JazzDb, articleId: WikiArticleId) {
  const rows = yield* jazz.all(
    app.externalDataObservations
      .select("*", "$createdAt")
      .where({ articleId })
      .orderBy("$createdAt", "desc"),
  )

  return yield* selectLatestObservationsByEntity(rows)
})

export const streamLatestArticleObservations = (
  jazz: JazzDb,
  articleId: WikiArticleId,
): Stream.Stream<ReadonlyArray<ExternalDataObserved>, JazzError | Schema.SchemaError> =>
  jazz
    .stream(
      app.externalDataObservations
        .select("*", "$createdAt")
        .where({ articleId })
        .orderBy("$createdAt", "desc"),
    )
    .pipe(Stream.mapEffect((rows) => selectLatestObservationsByEntity(rows)))

export const queryLatestObservationsByProvider = Effect.fn(
  "JazzEffectTable.queryLatestObservationsByProvider",
)(function* (jazz: JazzDb, provider: ExternalProvider) {
  const rows = yield* jazz.all(
    app.externalDataObservations
      .select("*", "$createdAt")
      .where({ provider })
      .orderBy("$createdAt", "desc"),
  )

  return yield* selectLatestObservationsByEntity(rows)
})

export type JazzTableWriteError = JazzError | JazzWriteRejected | Schema.SchemaError
