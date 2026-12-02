import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { WorkflowEngine } from "effect/workflow"

import {
  CommandRejectedError,
  RamaRuntime,
  makeMemoryStorage,
  makeRamaRuntime,
} from "../src/rama/index.js"
import {
  type ArticleId,
  type ClaimId,
  type EvaluationId,
  ExternalDataProviders,
  type GbifTaxonId,
  type ObservationId,
  type ObservationValueKey,
  type PersonId,
  type PlaceArticleId,
  type ProfileContextId,
  type ReportId,
  WikiCommands,
  WikiDepots,
  WikiModuleEffect,
  WikiWorkflowsLive,
  type WikidataId,
  externalNameValueKey,
  makeWikiQueries,
  utcMs,
} from "../src/wiki/index.js"

describe("Gororobas Wiki Projections on Refactored Single-Node Rama", () => {
  it.effect(
    "satisfies height moderation contract + closes the blocked-reporter settledReasons inoculation loophole",
    () =>
      Effect.gen(function* () {
        const mod = yield* WikiModuleEffect
        const runtime = yield* makeRamaRuntime(mod, makeMemoryStorage())
        const queries = makeWikiQueries(runtime)

        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "reporter" as PersonId, signedUpAt: utcMs(1_000), bootstrapVouched: true },
          { commandId: "boot-reporter" },
        )
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "troll" as PersonId, signedUpAt: utcMs(1_000), bootstrapVouched: true },
          { commandId: "boot-troll" },
        )

        const valueKeyA = "Syntropedia/cultivar/height/10-20" as ObservationValueKey
        const valueKeyB = "Syntropedia/cultivar/height/15-40" as ObservationValueKey

        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "import-A" as ClaimId,
            articleId: "cultivar" as ArticleId,
            minimumCm: 10,
            maximumCm: 20,
            provenance: {
              _tag: "EXTERNAL_PROVIDER",
              provider: "Syntropedia",
              observationId: "A" as ObservationId,
              valueKey: valueKeyA,
            },
            context: null,
          },
          { commandId: "hc-a" },
        )
        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "import-B" as ClaimId,
            articleId: "cultivar" as ArticleId,
            minimumCm: 15,
            maximumCm: 40,
            provenance: {
              _tag: "EXTERNAL_PROVIDER",
              provider: "Syntropedia",
              observationId: "B" as ObservationId,
              valueKey: valueKeyB,
            },
            context: null,
          },
          { commandId: "hc-b" },
        )

        const initial = Option.getOrThrow(
          yield* queries.getArticleHeight("cultivar" as ArticleId),
        )
        expect(initial.minimumCm).toBe(10)
        expect(initial.maximumCm).toBe(40)

        // Quality report leaves B visible
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-q1" as ReportId,
            articleId: "cultivar" as ArticleId,
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B" as ObservationId,
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "MISTAKEN",
            note: null,
            reporterId: "reporter" as PersonId,
            reportedAt: utcMs(2_000),
          },
          { commandId: "rep-q1" },
        )
        expect(
          Option.getOrThrow(yield* queries.getArticleHeight("cultivar" as ArticleId)).maximumCm,
        ).toBe(40)

        // Troll files an unrelated DANGEROUS report before moderator settles ONLY rep-q1 + rep-c1
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-troll" as ReportId,
            articleId: "cultivar" as ArticleId,
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B" as ObservationId,
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "DANGEROUS",
            note: null,
            reporterId: "troll" as PersonId,
            reportedAt: utcMs(2_500),
          },
          { commandId: "rep-troll" },
        )

        // Conduct report SPAM immediately hides B
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-c1" as ReportId,
            articleId: "cultivar" as ArticleId,
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B" as ObservationId,
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "SPAM",
            note: null,
            reporterId: "reporter" as PersonId,
            reportedAt: utcMs(3_000),
          },
          { commandId: "rep-c1" },
        )
        expect(
          Option.getOrThrow(yield* queries.getArticleHeight("cultivar" as ArticleId)).maximumCm,
        ).toBe(20)

        // Moderator settles ONLY rep-q1 and rep-c1 with KEEP (NOT rep-troll)
        yield* runtime.append(
          WikiDepots.ClaimReportSettled,
          {
            reportIds: ["rep-q1" as ReportId, "rep-c1" as ReportId],
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B" as ObservationId,
              property: "height",
              valueKey: valueKeyB,
            },
            verdict: "KEEP",
            note: null,
            authorIds: [],
            settledByPersonId: "mod" as PersonId,
            settledAt: utcMs(4_000),
          },
          { commandId: "settle-keep" },
        )
        expect(
          Option.getOrThrow(yield* queries.getArticleHeight("cultivar" as ArticleId)).maximumCm,
        ).toBe(40)

        // Re-reporting settled reason SPAM does NOT re-hide
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-c2" as ReportId,
            articleId: "cultivar" as ArticleId,
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B" as ObservationId,
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "SPAM",
            note: null,
            reporterId: "reporter" as PersonId,
            reportedAt: utcMs(5_000),
          },
          { commandId: "rep-c2" },
        )
        expect(
          Option.getOrThrow(yield* queries.getArticleHeight("cultivar" as ArticleId)).maximumCm,
        ).toBe(40)

        // Reporting DANGEROUS MUST STILL HIDE B (rep-troll was NOT in settled reportIds!)
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-c3" as ReportId,
            articleId: "cultivar" as ArticleId,
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B" as ObservationId,
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "DANGEROUS",
            note: null,
            reporterId: "reporter" as PersonId,
            reportedAt: utcMs(6_000),
          },
          { commandId: "rep-c3" },
        )
        expect(
          Option.getOrThrow(yield* queries.getArticleHeight("cultivar" as ArticleId)).maximumCm,
        ).toBe(20)

        // Blocking reporter invalidates their open DANGEROUS report and restores B
        yield* runtime.append(
          WikiDepots.PersonStandingDecided,
          {
            personId: "reporter" as PersonId,
            decision: "BLOCK",
            settlesReportIds: [],
            reason: "report abuse",
            decidedByPersonId: "mod" as PersonId,
            decidedAt: utcMs(7_000),
          },
          { commandId: "block-reporter" },
        )
        expect(
          Option.getOrThrow(yield* queries.getArticleHeight("cultivar" as ArticleId)).maximumCm,
        ).toBe(40)
      }),
  )

  it.effect(
    "retracts/restores across articles & cultivars, supports VouchForPerson retry idempotency, and enforces allowance anti-gaming",
    () =>
      Effect.gen(function* () {
        const mod = yield* WikiModuleEffect
        const runtime = yield* makeRamaRuntime(mod, makeMemoryStorage())
        const queries = makeWikiQueries(runtime)

        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "voucher" as PersonId, signedUpAt: utcMs(1_000), bootstrapVouched: true },
          { commandId: "s-voucher" },
        )
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "alice" as PersonId, signedUpAt: utcMs(1_000) },
          { commandId: "s-alice" },
        )

        for (const [idx, articleId] of ["species-1", "species-2", "species-3"]
          .map((s) => s as ArticleId)
          .entries()) {
          yield* runtime.append(
            WikiDepots.HeightClaim,
            {
              claimId: `alice-h-${idx}` as ClaimId,
              articleId,
              minimumCm: 100,
              maximumCm: 300,
              provenance: { _tag: "CONTRIBUTOR", personId: "alice" as PersonId },
              context: null,
            },
            { commandId: `ah-${idx}` },
          )
        }
        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "ext-cultivar" as ClaimId,
            articleId: "cultivar-1" as ArticleId,
            minimumCm: 80,
            maximumCm: 140,
            provenance: {
              _tag: "EXTERNAL_PROVIDER",
              provider: "Syntropedia",
              observationId: "obs-cult" as ObservationId,
              valueKey: "Syntropedia/cultivar-1/height/80-140" as ObservationValueKey,
            },
            context: null,
            cultivarParentArticleId: "species-1" as ArticleId,
          },
          { commandId: "ch-1" },
        )

        expect(Option.isNone(yield* queries.getArticleHeight("species-1" as ArticleId))).toBe(true)

        // Guarded VouchForPerson
        const vouchRes = yield* runtime.runGuardedCommand(
          WikiCommands.VouchForPerson,
          {
            voucherId: "voucher" as PersonId,
            vouchedPersonId: "alice" as PersonId,
            reason: "agroforestry workshop",
            commandId: "vouch-alice-1",
            vouchedAt: utcMs(10_000),
          },
          { now: utcMs(10_000) },
        )
        expect(vouchRes.deduplicated).toBe(false)

        // Retry with same commandId & vouchedAt MUST deduplicate cleanly (no false "already vouched"!)
        const vouchRetry = yield* runtime.runGuardedCommand(
          WikiCommands.VouchForPerson,
          {
            voucherId: "voucher" as PersonId,
            vouchedPersonId: "alice" as PersonId,
            reason: "agroforestry workshop",
            commandId: "vouch-alice-1",
            vouchedAt: utcMs(10_000),
          },
          { now: utcMs(15_000) },
        )
        expect(vouchRetry.deduplicated).toBe(true)
        expect(vouchRetry.offset).toBe(vouchRes.offset)

        const cultVouched = Option.getOrThrow(
          yield* queries.getArticleHeight("cultivar-1" as ArticleId),
        )
        expect(cultVouched.parentRange).toEqual({
          parentArticleId: "species-1",
          minimumCm: 100,
          maximumCm: 300,
        })

        // Over-allowance vouch rejected
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "bob" as PersonId, signedUpAt: utcMs(11_000) },
          { commandId: "s-bob" },
        )
        const overAllowance = yield* runtime
          .runGuardedCommand(
            WikiCommands.VouchForPerson,
            {
              voucherId: "voucher" as PersonId,
              vouchedPersonId: "bob" as PersonId,
              reason: "another friend",
              commandId: "vouch-bob-fail",
            },
            { now: utcMs(12_000) },
          )
          .pipe(Effect.result)
        expect(overAllowance._tag).toBe("Failure")
        if (overAllowance._tag === "Failure") {
          expect(overAllowance.failure).toBeInstanceOf(CommandRejectedError)
        }

        // Withdraw vouch -> retracts all 3 species + cultivar parentRange
        yield* runtime.append(
          WikiDepots.VouchWithdrawn,
          {
            voucherId: "voucher" as PersonId,
            vouchedPersonId: "alice" as PersonId,
            reason: "unsure",
            withdrawnAt: utcMs(20_000),
          },
          { commandId: "withdraw-alice" },
        )
        expect(Option.isNone(yield* queries.getArticleHeight("species-1" as ArticleId))).toBe(true)
        expect(
          Option.getOrThrow(yield* queries.getArticleHeight("cultivar-1" as ArticleId)).parentRange,
        ).toBeNull()
      }),
  )

  it.effect(
    "executes Effect Workflows for Wikidata/GBIF enrichment, hides moderated external names, and queries paginated SQL ModerationQueue",
    () =>
      Effect.gen(function* () {
        const fetchedWikidata: string[] = []
        const fetchedGbif: string[] = []

        const providersLayer = Layer.succeed(ExternalDataProviders, {
          fetchWikidataEntity: ({ wikidataId }) => {
            fetchedWikidata.push(wikidataId)
            return Effect.succeed({
              lastrevid: 999,
              labels: { pt: "Acácia-mimosa", en: "Silver wattle" },
              gbifTaxonIds: ["8P4G" as GbifTaxonId],
            })
          },
          fetchGbifTaxonMetadata: ({ taxonId }) => {
            fetchedGbif.push(taxonId)
            return Effect.succeed({
              scientificName: "Acacia dealbata",
              taxonRank: "SPECIES",
              classification: [
                { taxonId: "FAB" as GbifTaxonId, scientificName: "Fabaceae", taxonRank: "FAMILY" },
                {
                  taxonId: "8P4G" as GbifTaxonId,
                  scientificName: "Acacia dealbata",
                  taxonRank: "SPECIES",
                },
              ],
              vernacularNames: [{ vernacularName: "Mimosa", language: "pt" }],
            })
          },
        })

        const mod = yield* WikiModuleEffect
        const runtime = yield* makeRamaRuntime(mod, makeMemoryStorage())
        const queries = makeWikiQueries(runtime)

        const wfLayer = WikiWorkflowsLive.pipe(
          Layer.provide(Layer.succeed(RamaRuntime, runtime)),
          Layer.provide(providersLayer),
          Layer.provideMerge(WorkflowEngine.layerMemory),
        )

        yield* Effect.gen(function* () {
          yield* runtime.append(
            WikiDepots.PersonSignedUp,
            { personId: "curator" as PersonId, signedUpAt: utcMs(1_000), bootstrapVouched: true },
            { commandId: "s-curator" },
          )

          yield* runtime.append(
            WikiDepots.WikidataIdClaim,
            {
              claimId: "wd-c1" as ClaimId,
              articleId: "acacia-1" as ArticleId,
              wikidataId: "Q161254" as WikidataId,
              provenance: { _tag: "CONTRIBUTOR", personId: "curator" as PersonId },
              claimedAt: utcMs(2_000),
            },
            { commandId: "wd-c1" },
          )
          yield* runtime.append(
            WikiDepots.WikidataIdClaim,
            {
              claimId: "wd-c2" as ClaimId,
              articleId: "acacia-2" as ArticleId,
              wikidataId: "Q161254" as WikidataId,
              provenance: { _tag: "CONTRIBUTOR", personId: "curator" as PersonId },
              claimedAt: utcMs(3_000),
            },
            { commandId: "wd-c2" },
          )

          // Paginated + category-filtered SQL TablePState ModerationQueue query!
          const conflictsOnly = yield* queries.getModerationQueue({
            category: "WIKIDATA_ID_CONFLICT",
            limit: 10,
          })
          expect(conflictsOnly.length).toBe(1)
          expect(conflictsOnly[0]?._tag).toBe("WIKIDATA_ID_CONFLICT")

          // Reject wd-c1 -> hands over Q161254 to acacia-2 & clears conflict
          yield* runtime.append(
            WikiDepots.ClaimEvaluated,
            {
              evaluationId: "ev-1" as EvaluationId,
              claimId: "wd-c1" as ClaimId,
              status: "REJECTED",
              evaluatedByPersonId: "curator" as PersonId,
              evaluatedAt: utcMs(4_000),
            },
            { commandId: "ev-1" },
          )
          expect((yield* queries.getModerationQueue()).length).toBe(0)

          // Dispatch Effect Workflows -> Wikidata -> GBIF
          yield* runtime.dispatchWorkflows()
          yield* runtime.drain()
          yield* runtime.dispatchWorkflows()
          yield* runtime.drain()

          expect(fetchedWikidata).toContain("Q161254")
          expect(fetchedGbif).toContain("8P4G")

          const doc = Option.getOrThrow(
            yield* queries.getArticleDocument("acacia-2" as ArticleId),
          )
          expect(doc.names.pt.map((n) => n.value)).toEqual(["Acácia-mimosa", "Mimosa"])

          // Report the external GBIF vernacular name "Mimosa" for SPAM -> MUST hide immediately!
          const gbifNameKey = externalNameValueKey(
            "gbif",
            "acacia-2" as ArticleId,
            "pt",
            "mimosa",
          )
          yield* runtime.append(
            WikiDepots.ClaimReported,
            {
              reportId: "rep-gbif-name" as ReportId,
              articleId: "acacia-2" as ArticleId,
              target: {
                _tag: "OBSERVATION_VALUE",
                observationId: "obs-gbif" as ObservationId,
                property: "name",
                valueKey: gbifNameKey,
              },
              reason: "SPAM",
              note: null,
              reporterId: "curator" as PersonId,
              reportedAt: utcMs(5_000),
            },
            { commandId: "rep-gbif-name" },
          )

          const docAfterHide = Option.getOrThrow(
            yield* queries.getArticleDocument("acacia-2" as ArticleId),
          )
          expect(docAfterHide.names.pt.map((n) => n.value)).toEqual(["Acácia-mimosa"])

          // Pure-view zero-replay rebuild of AssembleArticleDocument!
          const viewRebuild = yield* runtime.rebuild({
            targetStageIds: ["AssembleArticleDocument"],
          })
          expect(viewRebuild.mode).toBe("pure_view_zero_replay")
          expect(viewRebuild.depotRecordsReplayed).toBe(0)
          expect(viewRebuild.matchesPreviousSnapshot).toBe(true)
        }).pipe(Effect.provide(wfLayer))
      }),
  )

  it.effect(
    "enforces PRIVATE profile context privacy in GetArticleHeightsForReader affinity ranking",
    () =>
      Effect.gen(function* () {
        const mod = yield* WikiModuleEffect
        const runtime = yield* makeRamaRuntime(mod, makeMemoryStorage())
        const queries = makeWikiQueries(runtime)

        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "grower" as PersonId, signedUpAt: utcMs(1_000), bootstrapVouched: true },
          { commandId: "s-grower" },
        )
        yield* runtime.append(
          WikiDepots.PlaceClimateProfileComputed,
          {
            placeArticleId: "place-highland" as PlaceArticleId,
            dataset: "CHELSA-v2",
            computedAt: utcMs(1_000),
            annualMeanTemperatureC: 18,
            annualPrecipitationMm: 1400,
            rainfallPattern: "unimodal",
            elevationBands: [],
          },
          { commandId: "clim-highland" },
        )
        yield* runtime.append(
          WikiDepots.ProfileContextRecorded,
          {
            _tag: "ADDED",
            profileContextId: "ctx-reader" as ProfileContextId,
            personId: "reader" as PersonId,
            label: "Reader farm",
            visibility: "PUBLIC",
            dimensions: [
              {
                _tag: "LOCATION",
                placeArticleId: "place-highland" as PlaceArticleId,
                ancestorPlaceArticleIds: [],
                elevation: { _tag: "DECLARED", meters: 1200 },
              },
            ],
          },
          { commandId: "ctx-reader" },
        )
        // Grower's context is PRIVATE!
        yield* runtime.append(
          WikiDepots.ProfileContextRecorded,
          {
            _tag: "ADDED",
            profileContextId: "ctx-private" as ProfileContextId,
            personId: "grower" as PersonId,
            label: "Secret location",
            visibility: "PRIVATE",
            dimensions: [
              {
                _tag: "LOCATION",
                placeArticleId: "place-highland" as PlaceArticleId,
                ancestorPlaceArticleIds: [],
                elevation: { _tag: "MEASURED", source: "GPS", meters: 1180 },
              },
            ],
          },
          { commandId: "ctx-private" },
        )
        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "hc-priv" as ClaimId,
            articleId: "coffee" as ArticleId,
            minimumCm: 180,
            maximumCm: 280,
            provenance: { _tag: "CONTRIBUTOR", personId: "grower" as PersonId },
            context: { _tag: "PROFILE_CONTEXT", profileContextId: "ctx-private" as ProfileContextId },
          },
          { commandId: "hc-priv" },
        )

        // Stranger ("reader") MUST NOT receive location/elevation affinity comparisons for grower's PRIVATE context!
        const forStranger = Option.getOrThrow(
          yield* queries.getArticleHeightsForReader({
            articleId: "coffee" as ArticleId,
            readerProfileContextId: "ctx-reader" as ProfileContextId,
            viewerPersonId: "reader" as PersonId,
          }),
        )
        expect(forStranger.rankedContributions[0]?.hasContextMatch).toBe(false)
        expect(forStranger.rankedContributions[0]?.comparisons).toEqual([])

        // Owner ("grower") CAN see affinity against their own PRIVATE context!
        const forOwner = Option.getOrThrow(
          yield* queries.getArticleHeightsForReader({
            articleId: "coffee" as ArticleId,
            readerProfileContextId: "ctx-reader" as ProfileContextId,
            viewerPersonId: "grower" as PersonId,
          }),
        )
        expect(forOwner.rankedContributions[0]?.hasContextMatch).toBe(true)
        expect(forOwner.rankedContributions[0]?.comparisons.length).toBeGreaterThan(0)
      }),
  )

  it.effect(
    "complexity regression: single ClaimReported at N=300 articles performs O(affected) bounded reads & writes (zero full-DB cascade!)",
    () =>
      Effect.gen(function* () {
        const mod = yield* WikiModuleEffect
        const runtime = yield* makeRamaRuntime(mod, makeMemoryStorage())

        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "founder" as PersonId, signedUpAt: utcMs(1_000), bootstrapVouched: true },
          { commandId: "boot-founder", ackLevel: "appendAck" },
        )

        // Seed 300 independent articles with height claims & Wikidata claims
        for (let i = 0; i < 300; i++) {
          yield* runtime.append(
            WikiDepots.HeightClaim,
            {
              claimId: `hc-${i}` as ClaimId,
              articleId: `article-${i}` as ArticleId,
              minimumCm: 50,
              maximumCm: 150,
              provenance: { _tag: "CONTRIBUTOR", personId: "founder" as PersonId },
              context: null,
            },
            { commandId: `cmd-hc-${i}`, ackLevel: "appendAck" },
          )
        }
        yield* runtime.drain(128)

        // Now file ONE ClaimReported on article-42 and inspect microbatch stats!
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-42" as ReportId,
            articleId: "article-42" as ArticleId,
            target: { _tag: "CLAIM", claimId: "hc-42" as ClaimId },
            reason: "SPAM",
            note: null,
            reporterId: "founder" as PersonId,
            reportedAt: utcMs(5_000),
          },
          { commandId: "cmd-rep-42", ackLevel: "appendAck" },
        )

        const batch = yield* runtime.processMicrobatch(10)
        expect(batch.processed).toBe(1)
        // Before refactor, this did >3,000 reads & >600 writes across all 300 articles.
        // Now it MUST stay strictly bounded O(1) relative to N=300!
        expect(batch.stats.baseReads).toBeLessThan(40)
        expect(batch.committedMutations).toBeLessThan(20)
      }),
  )
})
