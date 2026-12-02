import { TursoClient } from "@gororobas/effect-sql-turso"
import { Context, DateTime, Effect, Layer, Option, Schema, String as EffectString } from "effect"
import { SqlSchema } from "effect/sql"
import { SqlClient } from "effect/sql/SqlClient"
import { Activity, Workflow } from "effect/workflow"

import {
  CommandRejectedError,
  defineDepot,
  defineSqlProjection,
  defineStage,
  type KernelConfig,
  type ProjectionKernelService,
  registerWorkflow,
} from "./kernel.js"

// ─── Branded Domain Primitives ────────────────────────────────────────────────

export const PersonId = Schema.NonEmptyString.pipe(Schema.brand("PersonId"))
export type PersonId = typeof PersonId.Type

export const ArticleId = Schema.NonEmptyString.pipe(Schema.brand("ArticleId"))
export type ArticleId = typeof ArticleId.Type

export const ClaimId = Schema.NonEmptyString.pipe(Schema.brand("ClaimId"))
export type ClaimId = typeof ClaimId.Type

export const ReportId = Schema.NonEmptyString.pipe(Schema.brand("ReportId"))
export type ReportId = typeof ReportId.Type

export const WikidataId = Schema.String.check(Schema.isPattern(/^Q[1-9]\d*$/)).pipe(
  Schema.brand("WikidataId"),
)
export type WikidataId = typeof WikidataId.Type

export const UtcTimestamp = Schema.DateTimeUtcFromMillis
export type UtcTimestamp = typeof UtcTimestamp.Type

export const PersonStanding = Schema.Literals(["NEWCOMER", "VOUCHED", "BLOCKED"])
export type PersonStanding = typeof PersonStanding.Type

export const SupportedLanguage = Schema.Literals(["pt", "en", "es"])
export type SupportedLanguage = typeof SupportedLanguage.Type

export const ConductReportReason = Schema.Literals(["ABUSIVE", "SPAM", "FALSE", "DANGEROUS"])
export const QualityReportReason = Schema.Literals(["MISTAKEN", "OFF_TOPIC", "WRONG_ENTITY"])
export const ClaimReportReason = Schema.Literals([
  "ABUSIVE",
  "SPAM",
  "FALSE",
  "DANGEROUS",
  "MISTAKEN",
  "OFF_TOPIC",
  "WRONG_ENTITY",
])
export type ClaimReportReason = typeof ClaimReportReason.Type

export const isConductReason = (reason: ClaimReportReason): boolean =>
  reason === "ABUSIVE" || reason === "SPAM" || reason === "FALSE" || reason === "DANGEROUS"

/** Accent-folding helper for Turso trigram FTS columns. */
export const toSearchableText = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()

// ─── Event Depots (11 Depots, Including Versioned V2 + Loro CRDT Snapshots) ───

export const PersonSignedUpDepot = defineDepot({
  name: "PersonSignedUp",
  schema: Schema.Struct({
    personId: PersonId,
    signedUpAt: UtcTimestamp,
    bootstrapVouched: Schema.optional(Schema.Boolean),
  }),
})

export const PersonVouchedDepot = defineDepot({
  name: "PersonVouched",
  schema: Schema.Struct({
    voucherId: PersonId,
    vouchedPersonId: PersonId,
    reason: Schema.NonEmptyString,
    vouchedAt: UtcTimestamp,
  }),
})

export const VouchWithdrawnDepot = defineDepot({
  name: "VouchWithdrawn",
  schema: Schema.Struct({
    voucherId: PersonId,
    vouchedPersonId: PersonId,
    reason: Schema.NullOr(Schema.NonEmptyString),
    withdrawnAt: UtcTimestamp,
  }),
})

export const PersonStandingDecidedDepot = defineDepot({
  name: "PersonStandingDecided",
  schema: Schema.Struct({
    personId: PersonId,
    decision: Schema.Literals(["BLOCK", "UNBLOCK", "REVOKE_VOUCHES", "KEEP"]),
    reason: Schema.NonEmptyString,
    decidedAt: UtcTimestamp,
  }),
})

/** Version 2 depot: V1 records lacked `confidence` and are upcasted automatically on replay. */
export const HeightClaimDepot = defineDepot({
  name: "HeightClaim",
  version: 2,
  upcasters: {
    1: (raw) => {
      if (raw !== null && typeof raw === "object") {
        return { confidence: "OBSERVED", ...(raw as Record<string, unknown>) }
      }
      return raw
    },
  },
  schema: Schema.Struct({
    claimId: ClaimId,
    articleId: ArticleId,
    authorId: PersonId,
    minCm: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    maxCm: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    confidence: Schema.Literals(["OBSERVED", "ESTIMATED"]),
    claimedAt: UtcTimestamp,
  }),
})

export const ArticleNameClaimDepot = defineDepot({
  name: "ArticleNameClaim",
  schema: Schema.Struct({
    claimId: ClaimId,
    articleId: ArticleId,
    authorId: PersonId,
    language: SupportedLanguage,
    name: Schema.NonEmptyString,
    claimedAt: UtcTimestamp,
  }),
})

export const ClaimReportedDepot = defineDepot({
  name: "ClaimReported",
  schema: Schema.Struct({
    reportId: ReportId,
    targetKey: Schema.NonEmptyString,
    articleId: ArticleId,
    reporterId: PersonId,
    reason: ClaimReportReason,
    reportedAt: UtcTimestamp,
  }),
})

export const ClaimReportSettledDepot = defineDepot({
  name: "ClaimReportSettled",
  schema: Schema.Struct({
    reportId: ReportId,
    targetKey: Schema.NonEmptyString,
    articleId: ArticleId,
    decision: Schema.Literals(["DISMISS", "HIDE", "RESTORE"]),
    settledAt: UtcTimestamp,
  }),
})

export const WikidataIdClaimDepot = defineDepot({
  name: "WikidataIdClaim",
  schema: Schema.Struct({
    claimId: ClaimId,
    articleId: ArticleId,
    authorId: PersonId,
    wikidataId: WikidataId,
    claimedAt: UtcTimestamp,
  }),
})

export const WikidataRecordReceivedDepot = defineDepot({
  name: "WikidataRecordReceived",
  schema: Schema.Struct({
    articleId: ArticleId,
    wikidataId: WikidataId,
    scientificName: Schema.NonEmptyString,
    englishLabel: Schema.NonEmptyString,
    fetchedAt: UtcTimestamp,
  }),
})

/** Loro CRDT update/snapshot depot showing rich-text CRDTs flowing through the same kernel. */
export const LoroDocSnapshotRecordedDepot = defineDepot({
  name: "LoroDocSnapshotRecorded",
  schema: Schema.Struct({
    articleId: ArticleId,
    frontier: Schema.NonEmptyString,
    snapshotBase64: Schema.NonEmptyString,
    plainTextExtract: Schema.String,
    recordedById: PersonId,
    recordedAt: UtcTimestamp,
  }),
})

export const WikiDepots = [
  PersonSignedUpDepot,
  PersonVouchedDepot,
  VouchWithdrawnDepot,
  PersonStandingDecidedDepot,
  HeightClaimDepot,
  ArticleNameClaimDepot,
  ClaimReportedDepot,
  ClaimReportSettledDepot,
  WikidataIdClaimDepot,
  WikidataRecordReceivedDepot,
  LoroDocSnapshotRecordedDepot,
] as const

// ─── Effect Workflow: FetchWikidataWorkflow ───────────────────────────────────

export class WikidataFetchError extends Schema.TaggedError<WikidataFetchError>()(
  "WikidataFetchError",
  { wikidataId: Schema.String, message: Schema.String },
) {}

const WikidataEntityResult = Schema.Struct({
  scientificName: Schema.String,
  englishLabel: Schema.String,
})

export interface WikidataGatewayService {
  readonly fetchEntity: (
    wikidataId: WikidataId,
  ) => Effect.Effect<typeof WikidataEntityResult.Type, WikidataFetchError>
}

export class WikidataGateway extends Context.Service<WikidataGateway, WikidataGatewayService>()(
  "@gororobas/minimal-projection-kernel/WikidataGateway",
) {}

export const FetchWikidataWorkflow = Workflow.make("FetchWikidataWorkflow/v1", {
  payload: { articleId: ArticleId, wikidataId: WikidataId },
  success: Schema.Void,
  error: WikidataFetchError,
  idempotencyKey: (payload) => `wikidata:${payload.articleId}:${payload.wikidataId}`,
})

export const makeFetchWikidataWorkflowLayer = (kernel: ProjectionKernelService) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const gateway = yield* WikidataGateway
      return FetchWikidataWorkflow.toLayer((request) =>
        Effect.gen(function* () {
          const entity = yield* Activity.make({
            name: "fetch-wikidata-entity",
            success: WikidataEntityResult,
            error: WikidataFetchError,
            execute: gateway.fetchEntity(request.wikidataId),
          })
          const fetchedAt = yield* DateTime.now
          yield* kernel
            .append(
              WikidataRecordReceivedDepot,
              {
                articleId: request.articleId,
                wikidataId: request.wikidataId,
                scientificName: entity.scientificName,
                englishLabel: entity.englishLabel,
                fetchedAt,
              },
              {
                commandId: `wf:wikidata:${request.articleId}:${request.wikidataId}`,
                ack: "commit",
              },
            )
            .pipe(
              Effect.mapError(
                (err) =>
                  new WikidataFetchError({
                    wikidataId: request.wikidataId,
                    message: String(err),
                  }),
              ),
            )
        }),
      )
    }),
  )

// ─── Native Indexed SQLite/Turso Projection Tables ────────────────────────────

export const WikiPersonStandingTable = defineSqlProjection({
  name: "wiki_person_standing",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    person_id TEXT PRIMARY KEY,
    standing TEXT NOT NULL,
    bootstrap_vouched INTEGER NOT NULL DEFAULT 0,
    active_vouch_count INTEGER NOT NULL DEFAULT 0,
    vouches_revoked INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("standing")} ON ${t} (standing, updated_at_ms)`,
  ],
})

export const WikiPersonVouchesTable = defineSqlProjection({
  name: "wiki_person_vouches",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    voucher_id TEXT NOT NULL,
    vouched_person_id TEXT NOT NULL,
    active INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (voucher_id, vouched_person_id)
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("vouched")} ON ${t} (vouched_person_id, active)`,
  ],
})

export const WikiClaimReportsTable = defineSqlProjection({
  name: "wiki_claim_reports",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    report_id TEXT PRIMARY KEY,
    target_key TEXT NOT NULL,
    article_id TEXT NOT NULL,
    reporter_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    is_conduct INTEGER NOT NULL,
    status TEXT NOT NULL,
    decision TEXT,
    reported_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("target")} ON ${t} (target_key, status)`,
    `CREATE INDEX IF NOT EXISTS ${idx("reporter")} ON ${t} (reporter_id)`,
  ],
})

export const WikiClaimVisibilityTable = defineSqlProjection({
  name: "wiki_claim_visibility",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    target_key TEXT PRIMARY KEY,
    article_id TEXT NOT NULL,
    visible INTEGER NOT NULL,
    open_conduct_reports INTEGER NOT NULL,
    open_quality_reports INTEGER NOT NULL,
    settled_decision TEXT,
    updated_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("article")} ON ${t} (article_id, visible)`,
  ],
})

export const WikiHeightEvidenceTable = defineSqlProjection({
  name: "wiki_height_evidence",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    claim_id TEXT PRIMARY KEY,
    article_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    min_cm INTEGER NOT NULL,
    max_cm INTEGER NOT NULL,
    confidence TEXT NOT NULL,
    claimed_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("article")} ON ${t} (article_id)`,
    `CREATE INDEX IF NOT EXISTS ${idx("author")} ON ${t} (author_id)`,
  ],
})

export const WikiHeightSummariesTable = defineSqlProjection({
  name: "wiki_height_summaries",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    article_id TEXT PRIMARY KEY,
    min_cm INTEGER,
    max_cm INTEGER,
    total_claim_count INTEGER NOT NULL,
    visible_claim_count INTEGER NOT NULL
  )`,
})

export const WikiArticleNamesTable = defineSqlProjection({
  name: "wiki_article_names",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    claim_id TEXT PRIMARY KEY,
    article_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    language TEXT NOT NULL,
    name TEXT NOT NULL,
    claimed_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("article")} ON ${t} (article_id, language)`,
    `CREATE INDEX IF NOT EXISTS ${idx("author")} ON ${t} (author_id)`,
  ],
})

export const WikiWikidataClaimsTable = defineSqlProjection({
  name: "wiki_wikidata_claims",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    claim_id TEXT PRIMARY KEY,
    article_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    wikidata_id TEXT NOT NULL,
    claimed_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("article")} ON ${t} (article_id)`,
    `CREATE INDEX IF NOT EXISTS ${idx("wikidata")} ON ${t} (wikidata_id)`,
  ],
})

export const WikiWikidataStateTable = defineSqlProjection({
  name: "wiki_wikidata_state",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    article_id TEXT PRIMARY KEY,
    wikidata_id TEXT,
    conflict_wikidata_id TEXT,
    scientific_name TEXT,
    english_label TEXT,
    updated_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("wikidata")} ON ${t} (wikidata_id)`,
  ],
})

export const WikiLoroSnapshotsTable = defineSqlProjection({
  name: "wiki_loro_snapshots",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    article_id TEXT PRIMARY KEY,
    frontier TEXT NOT NULL,
    snapshot_base64 TEXT NOT NULL,
    plain_text_extract TEXT NOT NULL,
    recorded_by_id TEXT NOT NULL,
    recorded_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("author")} ON ${t} (recorded_by_id)`,
  ],
})

/** Pure View Table: real SQL paginated, priority-sorted, filterable moderation queue. */
export const WikiModerationQueueTable = defineSqlProjection({
  name: "wiki_moderation_queue",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    item_id TEXT PRIMARY KEY,
    item_kind TEXT NOT NULL,
    target_key TEXT NOT NULL,
    article_id TEXT,
    priority INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("queue")} ON ${t} (status, priority DESC, created_at_ms ASC)`,
  ],
})

/** Pure View Table: native Turso FTS-indexed article search combining names, Wikidata & Loro text. */
export const WikiArticleSearchTable = defineSqlProjection({
  name: "wiki_article_search",
  createTableSql: (t) => `CREATE TABLE IF NOT EXISTS ${t} (
    article_id TEXT PRIMARY KEY,
    primary_title TEXT NOT NULL,
    searchable_title TEXT NOT NULL,
    searchable_names TEXT NOT NULL,
    searchable_content TEXT NOT NULL,
    scientific_name TEXT
  )`,
  createIndexSqls: (t, idx) => [
    `CREATE INDEX IF NOT EXISTS ${idx("fts")} ON ${t} USING fts (
      searchable_title,
      searchable_names,
      searchable_content
    ) WITH (
      tokenizer = 'ngram',
      min_gram = 3,
      max_gram = 3,
      weights = 'searchable_title=8.0,searchable_names=4.0,searchable_content=1.0'
    )`,
  ],
})

export const WikiProjections = [
  WikiPersonStandingTable,
  WikiPersonVouchesTable,
  WikiClaimReportsTable,
  WikiClaimVisibilityTable,
  WikiHeightEvidenceTable,
  WikiHeightSummariesTable,
  WikiArticleNamesTable,
  WikiWikidataClaimsTable,
  WikiWikidataStateTable,
  WikiLoroSnapshotsTable,
  WikiModerationQueueTable,
  WikiArticleSearchTable,
] as const

// ─── Stage DAG: Evidence Folds + Pure Views ───────────────────────────────────

const recomputePersonStanding = (
  sql: SqlClient,
  standingRef: ReturnType<SqlClient["literal"]>,
  vouchesRef: ReturnType<SqlClient["literal"]>,
  personId: string,
  updatedAtMs: number,
) =>
  Effect.gen(function* () {
    const existing = (yield* sql<{ standing: string; bootstrapVouched: number; vouchesRevoked: number }>`
      SELECT standing, bootstrap_vouched, vouches_revoked FROM ${standingRef} WHERE person_id = ${personId}
    `)[0]
    if (existing === undefined) return
    const countRow = (yield* sql<{ cnt: number }>`
      SELECT COUNT(*) AS cnt
      FROM ${vouchesRef} v
      JOIN ${standingRef} voucher ON voucher.person_id = v.voucher_id
      WHERE v.vouched_person_id = ${personId}
        AND v.active = 1
        AND voucher.standing = 'VOUCHED'
        AND voucher.vouches_revoked = 0
    `)[0]
    const activeVouchCount = Number(countRow?.cnt ?? 0)
    const nextStanding =
      existing.standing === "BLOCKED"
        ? "BLOCKED"
        : existing.bootstrapVouched === 1 || activeVouchCount > 0
          ? "VOUCHED"
          : "NEWCOMER"
    yield* sql`
      UPDATE ${standingRef}
      SET standing = ${nextStanding}, active_vouch_count = ${activeVouchCount}, updated_at_ms = ${updatedAtMs}
      WHERE person_id = ${personId}
    `
  })

const FoldPersonStandingStage = defineStage({
  id: "fold-person-standing",
  kind: "fold",
  inputDepots: [
    PersonSignedUpDepot,
    PersonVouchedDepot,
    VouchWithdrawnDepot,
    PersonStandingDecidedDepot,
  ],
  outputTables: [WikiPersonStandingTable, WikiPersonVouchesTable],
  run: (ctx) =>
    Effect.gen(function* () {
      const standingRef = ctx.tableRef(WikiPersonStandingTable)
      const vouchesRef = ctx.tableRef(WikiPersonVouchesTable)
      const affectedPeople = new Set<string>()
      let latestMs = 0

      for (const e of ctx.allEvents) {
        if (e.depot === PersonSignedUpDepot.name) {
          const p = e.payload as typeof PersonSignedUpDepot.schema.Type
          const ts = DateTime.toEpochMillis(p.signedUpAt)
          latestMs = Math.max(latestMs, ts)
          const boot = p.bootstrapVouched ? 1 : 0
          yield* ctx.sql`
            INSERT INTO ${standingRef} (person_id, standing, bootstrap_vouched, active_vouch_count, vouches_revoked, updated_at_ms)
            VALUES (${p.personId}, ${boot ? "VOUCHED" : "NEWCOMER"}, ${boot}, 0, 0, ${ts})
            ON CONFLICT (person_id) DO NOTHING
          `
          affectedPeople.add(p.personId)
        } else if (e.depot === PersonVouchedDepot.name) {
          const p = e.payload as typeof PersonVouchedDepot.schema.Type
          const ts = DateTime.toEpochMillis(p.vouchedAt)
          latestMs = Math.max(latestMs, ts)
          yield* ctx.sql`
            INSERT INTO ${vouchesRef} (voucher_id, vouched_person_id, active, updated_at_ms)
            VALUES (${p.voucherId}, ${p.vouchedPersonId}, 1, ${ts})
            ON CONFLICT (voucher_id, vouched_person_id) DO UPDATE SET active = 1, updated_at_ms = excluded.updated_at_ms
          `
          affectedPeople.add(p.vouchedPersonId)
        } else if (e.depot === VouchWithdrawnDepot.name) {
          const p = e.payload as typeof VouchWithdrawnDepot.schema.Type
          const ts = DateTime.toEpochMillis(p.withdrawnAt)
          latestMs = Math.max(latestMs, ts)
          yield* ctx.sql`
            UPDATE ${vouchesRef} SET active = 0, updated_at_ms = ${ts}
            WHERE voucher_id = ${p.voucherId} AND vouched_person_id = ${p.vouchedPersonId}
          `
          affectedPeople.add(p.vouchedPersonId)
        } else if (e.depot === PersonStandingDecidedDepot.name) {
          const p = e.payload as typeof PersonStandingDecidedDepot.schema.Type
          const ts = DateTime.toEpochMillis(p.decidedAt)
          latestMs = Math.max(latestMs, ts)
          if (p.decision === "BLOCK") {
            yield* ctx.sql`UPDATE ${standingRef} SET standing = 'BLOCKED', updated_at_ms = ${ts} WHERE person_id = ${p.personId}`
          } else if (p.decision === "UNBLOCK") {
            yield* ctx.sql`UPDATE ${standingRef} SET standing = 'NEWCOMER', updated_at_ms = ${ts} WHERE person_id = ${p.personId}`
          } else if (p.decision === "REVOKE_VOUCHES") {
            yield* ctx.sql`UPDATE ${standingRef} SET vouches_revoked = 1, updated_at_ms = ${ts} WHERE person_id = ${p.personId}`
          }
          affectedPeople.add(p.personId)
          // Standing/revocation changes propagate to everyone this person vouched for.
          const vouchees = yield* ctx.sql<{ vouchedPersonId: string }>`
            SELECT vouched_person_id FROM ${vouchesRef} WHERE voucher_id = ${p.personId}
          `
          for (const row of vouchees) affectedPeople.add(row.vouchedPersonId)
        }
      }

      for (const personId of affectedPeople) {
        yield* recomputePersonStanding(ctx.sql, standingRef, vouchesRef, personId, latestMs)
      }
    }),
})

const recomputeTargetVisibility = (
  sql: SqlClient,
  reportsRef: ReturnType<SqlClient["literal"]>,
  standingRef: ReturnType<SqlClient["literal"]>,
  visRef: ReturnType<SqlClient["literal"]>,
  targetKey: string,
  updatedAtMs: number,
) =>
  Effect.gen(function* () {
    const rows = yield* sql<{
      articleId: string
      isConduct: number
      status: string
      decision: string | null
      reporterStanding: string | null
    }>`
      SELECT r.article_id, r.is_conduct, r.status, r.decision, p.standing AS reporter_standing
      FROM ${reportsRef} r
      LEFT JOIN ${standingRef} p ON p.person_id = r.reporter_id
      WHERE r.target_key = ${targetKey}
    `
    if (rows.length === 0) return
    const articleId = rows[0]!.articleId
    let openConduct = 0
    let openQuality = 0
    let settledDecision: string | null = null
    for (const r of rows) {
      if (r.status === "SETTLED") {
        settledDecision = r.decision
      } else if (r.reporterStanding !== "BLOCKED") {
        if (r.isConduct === 1) openConduct += 1
        else openQuality += 1
      }
    }
    const visible =
      settledDecision === "HIDE" ? 0 : settledDecision === "RESTORE" ? 1 : openConduct > 0 ? 0 : 1
    yield* sql`
      INSERT INTO ${visRef} (target_key, article_id, visible, open_conduct_reports, open_quality_reports, settled_decision, updated_at_ms)
      VALUES (${targetKey}, ${articleId}, ${visible}, ${openConduct}, ${openQuality}, ${settledDecision}, ${updatedAtMs})
      ON CONFLICT (target_key) DO UPDATE SET
        visible = excluded.visible,
        open_conduct_reports = excluded.open_conduct_reports,
        open_quality_reports = excluded.open_quality_reports,
        settled_decision = excluded.settled_decision,
        updated_at_ms = excluded.updated_at_ms
    `
  })

const FoldClaimVisibilityStage = defineStage({
  id: "fold-claim-visibility",
  kind: "fold",
  inputDepots: [ClaimReportedDepot, ClaimReportSettledDepot, PersonStandingDecidedDepot],
  outputTables: [WikiClaimReportsTable, WikiClaimVisibilityTable],
  upstreamStages: ["fold-person-standing"],
  run: (ctx) =>
    Effect.gen(function* () {
      const reportsRef = ctx.tableRef(WikiClaimReportsTable)
      const visRef = ctx.tableRef(WikiClaimVisibilityTable)
      const standingRef = ctx.tableRef(WikiPersonStandingTable)
      const affectedTargets = new Set<string>()
      let latestMs = 0

      for (const e of ctx.eventsOf(ClaimReportedDepot)) {
        const ts = DateTime.toEpochMillis(e.payload.reportedAt)
        latestMs = Math.max(latestMs, ts)
        yield* ctx.sql`
          INSERT INTO ${reportsRef} (report_id, target_key, article_id, reporter_id, reason, is_conduct, status, decision, reported_at_ms)
          VALUES (${e.payload.reportId}, ${e.payload.targetKey}, ${e.payload.articleId}, ${e.payload.reporterId}, ${e.payload.reason}, ${isConductReason(e.payload.reason) ? 1 : 0}, 'OPEN', NULL, ${ts})
          ON CONFLICT (report_id) DO NOTHING
        `
        affectedTargets.add(e.payload.targetKey)
      }

      for (const e of ctx.eventsOf(ClaimReportSettledDepot)) {
        const ts = DateTime.toEpochMillis(e.payload.settledAt)
        latestMs = Math.max(latestMs, ts)
        yield* ctx.sql`
          UPDATE ${reportsRef} SET status = 'SETTLED', decision = ${e.payload.decision}
          WHERE report_id = ${e.payload.reportId}
        `
        affectedTargets.add(e.payload.targetKey)
      }

      // Blocked-reporter invalidation: recompute targets reported by people whose standing changed.
      for (const e of ctx.eventsOf(PersonStandingDecidedDepot)) {
        latestMs = Math.max(latestMs, DateTime.toEpochMillis(e.payload.decidedAt))
        const reportedTargets = yield* ctx.sql<{ targetKey: string }>`
          SELECT DISTINCT target_key FROM ${reportsRef} WHERE reporter_id = ${e.payload.personId}
        `
        for (const row of reportedTargets) affectedTargets.add(row.targetKey)
      }

      for (const targetKey of affectedTargets) {
        yield* recomputeTargetVisibility(ctx.sql, reportsRef, standingRef, visRef, targetKey, latestMs)
      }
    }),
})

const FoldHeightClaimsStage = defineStage({
  id: "fold-height-claims",
  kind: "fold",
  inputDepots: [
    HeightClaimDepot,
    PersonVouchedDepot,
    VouchWithdrawnDepot,
    PersonStandingDecidedDepot,
    ClaimReportedDepot,
    ClaimReportSettledDepot,
  ],
  outputTables: [WikiHeightEvidenceTable, WikiHeightSummariesTable],
  upstreamStages: ["fold-person-standing", "fold-claim-visibility"],
  run: (ctx) =>
    Effect.gen(function* () {
      const evidenceRef = ctx.tableRef(WikiHeightEvidenceTable)
      const summariesRef = ctx.tableRef(WikiHeightSummariesTable)
      const standingRef = ctx.tableRef(WikiPersonStandingTable)
      const vouchesRef = ctx.tableRef(WikiPersonVouchesTable)
      const visRef = ctx.tableRef(WikiClaimVisibilityTable)
      const reportsRef = ctx.tableRef(WikiClaimReportsTable)

      const affectedArticles = new Set<string>()
      const affectedPeople = new Set<string>()

      for (const e of ctx.eventsOf(HeightClaimDepot)) {
        yield* ctx.sql`
          INSERT INTO ${evidenceRef} (claim_id, article_id, author_id, min_cm, max_cm, confidence, claimed_at_ms)
          VALUES (${e.payload.claimId}, ${e.payload.articleId}, ${e.payload.authorId}, ${e.payload.minCm}, ${e.payload.maxCm}, ${e.payload.confidence}, ${DateTime.toEpochMillis(e.payload.claimedAt)})
          ON CONFLICT (claim_id) DO NOTHING
        `
        affectedArticles.add(e.payload.articleId)
      }

      for (const e of ctx.eventsOf(PersonVouchedDepot)) affectedPeople.add(e.payload.vouchedPersonId)
      for (const e of ctx.eventsOf(VouchWithdrawnDepot)) affectedPeople.add(e.payload.vouchedPersonId)
      for (const e of ctx.eventsOf(PersonStandingDecidedDepot)) {
        affectedPeople.add(e.payload.personId)
        const vouchees = yield* ctx.sql<{ vouchedPersonId: string }>`
          SELECT vouched_person_id FROM ${vouchesRef} WHERE voucher_id = ${e.payload.personId}
        `
        for (const r of vouchees) affectedPeople.add(r.vouchedPersonId)
        const repArticles = yield* ctx.sql<{ articleId: string }>`
          SELECT DISTINCT article_id FROM ${reportsRef} WHERE reporter_id = ${e.payload.personId}
        `
        for (const r of repArticles) affectedArticles.add(r.articleId)
      }
      for (const e of ctx.eventsOf(ClaimReportedDepot)) affectedArticles.add(e.payload.articleId)
      for (const e of ctx.eventsOf(ClaimReportSettledDepot)) affectedArticles.add(e.payload.articleId)

      // O(affected) reverse-index lookup via indexed author_id column.
      for (const personId of affectedPeople) {
        const rows = yield* ctx.sql<{ articleId: string }>`
          SELECT DISTINCT article_id FROM ${evidenceRef} WHERE author_id = ${personId}
        `
        for (const r of rows) affectedArticles.add(r.articleId)
      }

      for (const articleId of affectedArticles) {
        const agg = (yield* ctx.sql<{
          totalCount: number
          visibleCount: number
          minCm: number | null
          maxCm: number | null
        }>`
          SELECT
            COUNT(*) AS total_count,
            SUM(CASE WHEN p.standing = 'VOUCHED' AND COALESCE(v.visible, 1) = 1 THEN 1 ELSE 0 END) AS visible_count,
            MIN(CASE WHEN p.standing = 'VOUCHED' AND COALESCE(v.visible, 1) = 1 THEN e.min_cm END) AS min_cm,
            MAX(CASE WHEN p.standing = 'VOUCHED' AND COALESCE(v.visible, 1) = 1 THEN e.max_cm END) AS max_cm
          FROM ${evidenceRef} e
          LEFT JOIN ${standingRef} p ON p.person_id = e.author_id
          LEFT JOIN ${visRef} v ON v.target_key = ('claim:' || e.claim_id)
          WHERE e.article_id = ${articleId}
        `)[0]
        yield* ctx.sql`
          INSERT INTO ${summariesRef} (article_id, min_cm, max_cm, total_claim_count, visible_claim_count)
          VALUES (${articleId}, ${agg?.minCm ?? null}, ${agg?.maxCm ?? null}, ${Number(agg?.totalCount ?? 0)}, ${Number(agg?.visibleCount ?? 0)})
          ON CONFLICT (article_id) DO UPDATE SET
            min_cm = excluded.min_cm,
            max_cm = excluded.max_cm,
            total_claim_count = excluded.total_claim_count,
            visible_claim_count = excluded.visible_claim_count
        `
      }
    }),
})

const FoldArticleNamesStage = defineStage({
  id: "fold-article-names",
  kind: "fold",
  inputDepots: [ArticleNameClaimDepot],
  outputTables: [WikiArticleNamesTable],
  upstreamStages: ["fold-person-standing", "fold-claim-visibility"],
  run: (ctx) =>
    Effect.forEach(
      ctx.eventsOf(ArticleNameClaimDepot),
      (e) =>
        ctx.sql`
          INSERT INTO ${ctx.tableRef(WikiArticleNamesTable)} (claim_id, article_id, author_id, language, name, claimed_at_ms)
          VALUES (${e.payload.claimId}, ${e.payload.articleId}, ${e.payload.authorId}, ${e.payload.language}, ${e.payload.name}, ${DateTime.toEpochMillis(e.payload.claimedAt)})
          ON CONFLICT (claim_id) DO NOTHING
        `,
      { discard: true },
    ),
})

const FoldWikidataStage = defineStage({
  id: "fold-wikidata",
  kind: "fold",
  inputDepots: [WikidataIdClaimDepot, WikidataRecordReceivedDepot],
  outputTables: [WikiWikidataClaimsTable, WikiWikidataStateTable],
  upstreamStages: ["fold-person-standing", "fold-claim-visibility"],
  run: (ctx) =>
    Effect.gen(function* () {
      const claimsRef = ctx.tableRef(WikiWikidataClaimsTable)
      const stateRef = ctx.tableRef(WikiWikidataStateTable)
      const standingRef = ctx.tableRef(WikiPersonStandingTable)
      const visRef = ctx.tableRef(WikiClaimVisibilityTable)

      for (const e of ctx.eventsOf(WikidataIdClaimDepot)) {
        const ts = DateTime.toEpochMillis(e.payload.claimedAt)
        yield* ctx.sql`
          INSERT INTO ${claimsRef} (claim_id, article_id, author_id, wikidata_id, claimed_at_ms)
          VALUES (${e.payload.claimId}, ${e.payload.articleId}, ${e.payload.authorId}, ${e.payload.wikidataId}, ${ts})
          ON CONFLICT (claim_id) DO NOTHING
        `
        // Check if author is vouched & claim is visible, and enforce exclusive Wikidata ID ownership.
        const author = (yield* ctx.sql<{ standing: string }>`
          SELECT standing FROM ${standingRef} WHERE person_id = ${e.payload.authorId}
        `)[0]
        const vis = (yield* ctx.sql<{ visible: number }>`
          SELECT visible FROM ${visRef} WHERE target_key = ${`claim:${e.payload.claimId}`}
        `)[0]
        if (author?.standing !== "VOUCHED" || vis?.visible === 0) continue

        const existingOwner = (yield* ctx.sql<{ articleId: string }>`
          SELECT article_id FROM ${stateRef}
          WHERE wikidata_id = ${e.payload.wikidataId} AND article_id != ${e.payload.articleId}
        `)[0]
        if (existingOwner !== undefined) {
          yield* ctx.sql`
            INSERT INTO ${stateRef} (article_id, wikidata_id, conflict_wikidata_id, scientific_name, english_label, updated_at_ms)
            VALUES (${e.payload.articleId}, NULL, ${e.payload.wikidataId}, NULL, NULL, ${ts})
            ON CONFLICT (article_id) DO UPDATE SET conflict_wikidata_id = excluded.conflict_wikidata_id, updated_at_ms = excluded.updated_at_ms
          `
        } else {
          yield* ctx.sql`
            INSERT INTO ${stateRef} (article_id, wikidata_id, conflict_wikidata_id, scientific_name, english_label, updated_at_ms)
            VALUES (${e.payload.articleId}, ${e.payload.wikidataId}, NULL, NULL, NULL, ${ts})
            ON CONFLICT (article_id) DO UPDATE SET wikidata_id = excluded.wikidata_id, conflict_wikidata_id = NULL, updated_at_ms = excluded.updated_at_ms
          `
          yield* ctx.enqueueWorkflow(
            FetchWikidataWorkflow,
            { articleId: e.payload.articleId, wikidataId: e.payload.wikidataId },
            e.offset,
            e.traceContext,
          )
        }
      }

      for (const e of ctx.eventsOf(WikidataRecordReceivedDepot)) {
        const ts = DateTime.toEpochMillis(e.payload.fetchedAt)
        yield* ctx.sql`
          INSERT INTO ${stateRef} (article_id, wikidata_id, conflict_wikidata_id, scientific_name, english_label, updated_at_ms)
          VALUES (${e.payload.articleId}, ${e.payload.wikidataId}, NULL, ${e.payload.scientificName}, ${e.payload.englishLabel}, ${ts})
          ON CONFLICT (article_id) DO UPDATE SET
            scientific_name = excluded.scientific_name,
            english_label = excluded.english_label,
            updated_at_ms = excluded.updated_at_ms
        `
      }
    }),
})

const FoldLoroSnapshotsStage = defineStage({
  id: "fold-loro-snapshots",
  kind: "fold",
  inputDepots: [LoroDocSnapshotRecordedDepot],
  outputTables: [WikiLoroSnapshotsTable],
  upstreamStages: ["fold-person-standing"],
  run: (ctx) =>
    Effect.forEach(
      ctx.eventsOf(LoroDocSnapshotRecordedDepot),
      (e) =>
        ctx.sql`
          INSERT INTO ${ctx.tableRef(WikiLoroSnapshotsTable)} (article_id, frontier, snapshot_base64, plain_text_extract, recorded_by_id, recorded_at_ms)
          VALUES (${e.payload.articleId}, ${e.payload.frontier}, ${e.payload.snapshotBase64}, ${e.payload.plainTextExtract}, ${e.payload.recordedById}, ${DateTime.toEpochMillis(e.payload.recordedAt)})
          ON CONFLICT (article_id) DO UPDATE SET
            frontier = excluded.frontier,
            snapshot_base64 = excluded.snapshot_base64,
            plain_text_extract = excluded.plain_text_extract,
            recorded_by_id = excluded.recorded_by_id,
            recorded_at_ms = excluded.recorded_at_ms
        `,
      { discard: true },
    ),
})

/** Pure View Stage: builds paginated, priority-sorted moderation queue from SQL fold tables. */
export const ViewModerationQueueStage = defineStage({
  id: "view-moderation-queue",
  kind: "view",
  inputDepots: [],
  outputTables: [WikiModerationQueueTable],
  upstreamStages: ["fold-person-standing", "fold-claim-visibility", "fold-wikidata"],
  run: (ctx) =>
    Effect.gen(function* () {
      const queueRef = ctx.tableRef(WikiModerationQueueTable)
      const standingRef = ctx.tableRef(WikiPersonStandingTable)
      const reportsRef = ctx.tableRef(WikiClaimReportsTable)
      const wikidataRef = ctx.tableRef(WikiWikidataStateTable)

      yield* ctx.sql`DELETE FROM ${queueRef}`
      // 1. Newcomers awaiting vouching (priority 10)
      yield* ctx.sql`
        INSERT INTO ${queueRef} (item_id, item_kind, target_key, article_id, priority, reason, status, created_at_ms)
        SELECT 'newcomer:' || person_id, 'NEWCOMER', 'person:' || person_id, NULL, 10, 'AWAITING_VOUCH', 'OPEN', updated_at_ms
        FROM ${standingRef}
        WHERE standing = 'NEWCOMER'
      `
      // 2. Open claim reports from non-blocked reporters (conduct=100, quality=50)
      yield* ctx.sql`
        INSERT INTO ${queueRef} (item_id, item_kind, target_key, article_id, priority, reason, status, created_at_ms)
        SELECT 'report:' || r.report_id,
               CASE WHEN r.is_conduct = 1 THEN 'CONDUCT_REPORT' ELSE 'QUALITY_REPORT' END,
               r.target_key,
               r.article_id,
               CASE WHEN r.is_conduct = 1 THEN 100 ELSE 50 END,
               r.reason,
               'OPEN',
               r.reported_at_ms
        FROM ${reportsRef} r
        LEFT JOIN ${standingRef} p ON p.person_id = r.reporter_id
        WHERE r.status = 'OPEN' AND COALESCE(p.standing, 'NEWCOMER') != 'BLOCKED'
      `
      // 3. Wikidata ID ownership conflicts (priority 70)
      yield* ctx.sql`
        INSERT INTO ${queueRef} (item_id, item_kind, target_key, article_id, priority, reason, status, created_at_ms)
        SELECT 'wikidata-conflict:' || article_id, 'WIKIDATA_CONFLICT', 'wikidata:' || conflict_wikidata_id, article_id, 70, 'DUPLICATE_WIKIDATA_ID', 'OPEN', updated_at_ms
        FROM ${wikidataRef}
        WHERE conflict_wikidata_id IS NOT NULL
      `
    }),
})

/** Pure View Stage: builds Turso FTS-indexed search table from visible names, Wikidata & Loro text. */
export const ViewArticleSearchStage = defineStage({
  id: "view-article-search",
  kind: "view",
  inputDepots: [],
  outputTables: [WikiArticleSearchTable],
  upstreamStages: [
    "fold-person-standing",
    "fold-claim-visibility",
    "fold-article-names",
    "fold-wikidata",
    "fold-loro-snapshots",
  ],
  run: (ctx) =>
    Effect.gen(function* () {
      const searchRef = ctx.tableRef(WikiArticleSearchTable)
      const namesRef = ctx.tableRef(WikiArticleNamesTable)
      const standingRef = ctx.tableRef(WikiPersonStandingTable)
      const visRef = ctx.tableRef(WikiClaimVisibilityTable)
      const wikidataRef = ctx.tableRef(WikiWikidataStateTable)
      const loroRef = ctx.tableRef(WikiLoroSnapshotsTable)

      yield* ctx.sql`DELETE FROM ${searchRef}`

      const visibleNames = yield* ctx.sql<{ articleId: string; name: string }>`
        SELECT n.article_id, n.name
        FROM ${namesRef} n
        JOIN ${standingRef} p ON p.person_id = n.author_id
        LEFT JOIN ${visRef} v ON v.target_key = ('claim:' || n.claim_id)
        WHERE p.standing = 'VOUCHED' AND COALESCE(v.visible, 1) = 1
        ORDER BY n.claimed_at_ms ASC
      `
      const wikidataRows = yield* ctx.sql<{
        articleId: string
        scientificName: string | null
        englishLabel: string | null
      }>`SELECT article_id, scientific_name, english_label FROM ${wikidataRef}`
      const loroRows = yield* ctx.sql<{ articleId: string; plainTextExtract: string }>`
        SELECT l.article_id, l.plain_text_extract
        FROM ${loroRef} l
        JOIN ${standingRef} p ON p.person_id = l.recorded_by_id
        WHERE p.standing = 'VOUCHED'
      `

      const articleIds = new Set<string>()
      const namesByArticle = new Map<string, Array<string>>()
      for (const r of visibleNames) {
        articleIds.add(r.articleId)
        const list = namesByArticle.get(r.articleId) ?? []
        list.push(r.name)
        namesByArticle.set(r.articleId, list)
      }
      const wikidataByArticle = new Map(wikidataRows.map((r) => [r.articleId, r]))
      for (const r of wikidataRows) articleIds.add(r.articleId)
      const loroByArticle = new Map(loroRows.map((r) => [r.articleId, r.plainTextExtract]))
      for (const r of loroRows) articleIds.add(r.articleId)

      for (const articleId of articleIds) {
        const names = namesByArticle.get(articleId) ?? []
        const wd = wikidataByArticle.get(articleId)
        const primaryTitle = names[0] ?? wd?.englishLabel ?? wd?.scientificName ?? articleId
        const allNames = [...names, ...(wd?.englishLabel ? [wd.englishLabel] : []), ...(wd?.scientificName ? [wd.scientificName] : [])]
        const content = loroByArticle.get(articleId) ?? ""
        yield* ctx.sql`
          INSERT INTO ${searchRef} (article_id, primary_title, searchable_title, searchable_names, searchable_content, scientific_name)
          VALUES (
            ${articleId},
            ${primaryTitle},
            ${toSearchableText(primaryTitle)},
            ${toSearchableText(allNames.join(" "))},
            ${toSearchableText(content)},
            ${wd?.scientificName ?? null}
          )
        `
      }
    }),
})

export const makeWikiKernelConfig = (): KernelConfig => ({
  topologyName: "gororobas-wiki-minimal",
  depots: WikiDepots,
  projections: WikiProjections,
  stages: [
    FoldPersonStandingStage,
    FoldClaimVisibilityStage,
    FoldHeightClaimsStage,
    FoldArticleNamesStage,
    FoldWikidataStage,
    FoldLoroSnapshotsStage,
    ViewModerationQueueStage,
    ViewArticleSearchStage,
  ],
  workflows: [registerWorkflow(FetchWikidataWorkflow)],
})

// ─── Turso SQL Layer & Domain Queries / Guarded Commands ──────────────────────

export const makeWikiTursoLayer = (filename: string) =>
  TursoClient.layer({
    filename,
    readonly: false,
    experimental: ["index_method"],
    transformResultNames: EffectString.snakeToCamel,
    transformQueryNames: EffectString.camelToSnake,
  })

/** Guarded command: verifies voucher is VOUCHED (not revoked) and target is not BLOCKED under the write gate. */
export const vouchForPerson = (
  kernel: ProjectionKernelService,
  input: {
    readonly voucherId: PersonId
    readonly vouchedPersonId: PersonId
    readonly reason: string
    readonly commandId: string
    readonly vouchedAt: DateTime.Utc
  },
) =>
  kernel.runGuardedCommand({
    name: "VouchForPerson",
    depot: PersonVouchedDepot,
    commandId: input.commandId,
    ack: "commit",
    check: ({ sql, tableRef }) =>
      Effect.gen(function* () {
        if (input.voucherId === input.vouchedPersonId) {
          return yield* new CommandRejectedError({
            commandName: "VouchForPerson",
            reason: "Cannot vouch for self",
          })
        }
        const standingRef = tableRef(WikiPersonStandingTable)
        const voucher = (yield* sql<{ standing: string; vouchesRevoked: number }>`
          SELECT standing, vouches_revoked FROM ${standingRef} WHERE person_id = ${input.voucherId}
        `)[0]
        if (voucher?.standing !== "VOUCHED" || voucher.vouchesRevoked === 1) {
          return yield* new CommandRejectedError({
            commandName: "VouchForPerson",
            reason: `Voucher ${input.voucherId} is not eligible to vouch`,
          })
        }
        const target = (yield* sql<{ standing: string }>`
          SELECT standing FROM ${standingRef} WHERE person_id = ${input.vouchedPersonId}
        `)[0]
        if (target === undefined || target.standing === "BLOCKED") {
          return yield* new CommandRejectedError({
            commandName: "VouchForPerson",
            reason: `Target ${input.vouchedPersonId} cannot be vouched`,
          })
        }
        return {
          voucherId: input.voucherId,
          vouchedPersonId: input.vouchedPersonId,
          reason: input.reason,
          vouchedAt: input.vouchedAt,
        }
      }),
  })

export const HeightSummaryRow = Schema.Struct({
  articleId: Schema.String,
  minCm: Schema.NullOr(Schema.Number),
  maxCm: Schema.NullOr(Schema.Number),
  totalClaimCount: Schema.Number,
  visibleClaimCount: Schema.Number,
})

export const getHeightSummary = SqlSchema.findOneOption({
  Request: ArticleId,
  Result: HeightSummaryRow,
  execute: (articleId) =>
    SqlClient.use(
      (sql) =>
        sql`SELECT article_id, min_cm, max_cm, total_claim_count, visible_claim_count FROM wiki_height_summaries WHERE article_id = ${articleId}`,
    ),
})

export const PersonStandingRow = Schema.Struct({
  personId: Schema.String,
  standing: PersonStanding,
  activeVouchCount: Schema.Number,
  vouchesRevoked: Schema.Number,
})

export const getPersonStanding = SqlSchema.findOneOption({
  Request: PersonId,
  Result: PersonStandingRow,
  execute: (personId) =>
    SqlClient.use(
      (sql) =>
        sql`SELECT person_id, standing, active_vouch_count, vouches_revoked FROM wiki_person_standing WHERE person_id = ${personId}`,
    ),
})

export const ModerationQueueRow = Schema.Struct({
  itemId: Schema.String,
  itemKind: Schema.String,
  targetKey: Schema.String,
  articleId: Schema.NullOr(Schema.String),
  priority: Schema.Number,
  reason: Schema.String,
  status: Schema.String,
  createdAtMs: Schema.Number,
})

/** Real paginated, priority-sorted, filterable SQL query directly over `wiki_moderation_queue`. */
export const queryModerationQueue = SqlSchema.findAll({
  Request: Schema.Struct({
    itemKind: Schema.optional(Schema.String),
    limit: Schema.Int,
    offset: Schema.Int,
  }),
  Result: ModerationQueueRow,
  execute: ({ itemKind, limit, offset }) =>
    SqlClient.use((sql) =>
      itemKind !== undefined
        ? sql`
            SELECT item_id, item_kind, target_key, article_id, priority, reason, status, created_at_ms
            FROM wiki_moderation_queue
            WHERE status = 'OPEN' AND item_kind = ${itemKind}
            ORDER BY priority DESC, created_at_ms ASC, item_id ASC
            LIMIT ${sql.literal(String(limit))} OFFSET ${sql.literal(String(offset))}
          `
        : sql`
            SELECT item_id, item_kind, target_key, article_id, priority, reason, status, created_at_ms
            FROM wiki_moderation_queue
            WHERE status = 'OPEN'
            ORDER BY priority DESC, created_at_ms ASC, item_id ASC
            LIMIT ${sql.literal(String(limit))} OFFSET ${sql.literal(String(offset))}
          `,
    ),
})

export const ArticleSearchHit = Schema.Struct({
  articleId: Schema.String,
  primaryTitle: Schema.String,
  scientificName: Schema.NullOr(Schema.String),
  score: Schema.Number,
})

/** Real Turso trigram FTS query against the active generation's physical search table. */
export const searchArticlesFts = (
  kernel: ProjectionKernelService,
  text: string,
  limit = 20,
) =>
  Effect.gen(function* () {
    const terms = toSearchableText(text)
      .split(" ")
      .filter((t) => t.length >= 3 && /^[\p{L}\p{N}]+$/u.test(t))
      .slice(0, 12)
    if (terms.length === 0) return [] as ReadonlyArray<typeof ArticleSearchHit.Type>

    const physicalTable = yield* kernel.activeTable(WikiArticleSearchTable)
    const runSearch = SqlSchema.findAll({
      Request: Schema.Void,
      Result: ArticleSearchHit,
      execute: () =>
        SqlClient.use((sql) => {
          const tableLit = sql.literal(physicalTable)
          // Turso 0.8.3 requires literal FTS query strings for non-zero BM25 scores.
          const queryLit = sql.literal(`'${terms.map((t) => `+${t}`).join(" ")}'`)
          return sql`
            SELECT
              article_id,
              primary_title,
              scientific_name,
              fts_score(searchable_title, searchable_names, searchable_content, ${queryLit}) AS score
            FROM ${tableLit}
            WHERE fts_match(searchable_title, searchable_names, searchable_content, ${queryLit})
            ORDER BY score DESC, article_id ASC
            LIMIT ${sql.literal(String(limit))}
          `
        }),
    })
    return yield* runSearch(undefined)
  })

export const getClaimVisibility = SqlSchema.findOneOption({
  Request: Schema.String,
  Result: Schema.Struct({
    targetKey: Schema.String,
    visible: Schema.Number,
    openConductReports: Schema.Number,
    openQualityReports: Schema.Number,
  }),
  execute: (targetKey) =>
    SqlClient.use(
      (sql) =>
        sql`SELECT target_key, visible, open_conduct_reports, open_quality_reports FROM wiki_claim_visibility WHERE target_key = ${targetKey}`,
    ),
})

export const getOptionOrThrow = <A>(opt: Option.Option<A>, label: string): A => {
  if (Option.isNone(opt)) throw new Error(`Expected Some(${label})`)
  return opt.value
}
