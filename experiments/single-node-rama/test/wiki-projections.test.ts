import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"

import {
  CommandRejectedError,
  createRamaRuntime,
  makeMemoryStorage,
} from "../src/rama/index.js"
import {
  type ExternalDataProviders,
  WikiDepots,
  WikiPStates,
  createWikiModule,
  makeWikiQueries,
} from "../src/wiki/index.js"

describe("Gororobas Wiki Projections on Single-Node Rama", () => {
  it("satisfies the height moderation contract: conduct hides immediately, quality leaves visible, KEEP restores, verdict reason idempotency holds", async () => {
    const wiki = createWikiModule()
    const mod = await Effect.runPromise(wiki.moduleEffect)
    const runtime = await Effect.runPromise(createRamaRuntime(mod, makeMemoryStorage()))
    const queries = makeWikiQueries(runtime)

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "reporter", signedUpAtMs: 1_000, bootstrapVouched: true },
          { commandId: "boot-reporter" },
        )

        const valueKeyA = "Syntropedia/cultivar/height/10-20"
        const valueKeyB = "Syntropedia/cultivar/height/15-40"

        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "import-A",
            articleId: "cultivar",
            minimumCm: 10,
            maximumCm: 20,
            provenance: {
              _tag: "EXTERNAL_PROVIDER",
              provider: "Syntropedia",
              observationId: "A",
              valueKey: valueKeyA,
            },
            context: null,
          },
          { commandId: "hc-a" },
        )
        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "import-B",
            articleId: "cultivar",
            minimumCm: 15,
            maximumCm: 40,
            provenance: {
              _tag: "EXTERNAL_PROVIDER",
              provider: "Syntropedia",
              observationId: "B",
              valueKey: valueKeyB,
            },
            context: null,
          },
          { commandId: "hc-b" },
        )

        // 1. Both A (10-20) and B (15-40) -> 10-40 cm, sources A & B.
        const initial = Option.getOrThrow(yield* queries.getArticleHeight("cultivar"))
        expect(initial.minimumCm).toBe(10)
        expect(initial.maximumCm).toBe(40)
        expect(initial.sources.map((s) => s.claimId)).toEqual(["import-A", "import-B"])

        // 2. Open quality report (MISTAKEN) on B leaves B visible in public summary!
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-q1",
            articleId: "cultivar",
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B",
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "MISTAKEN",
            note: null,
            reporterId: "reporter",
            reportedAtMs: 2_000,
          },
          { commandId: "rep-q1" },
        )
        const afterQuality = Option.getOrThrow(yield* queries.getArticleHeight("cultivar"))
        expect(afterQuality.maximumCm).toBe(40)
        expect(afterQuality.sources.length).toBe(2)

        // 3. Open conduct report (SPAM) on B immediately hides B -> 10-20 cm, source A only!
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-c1",
            articleId: "cultivar",
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B",
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "SPAM",
            note: null,
            reporterId: "reporter",
            reportedAtMs: 3_000,
          },
          { commandId: "rep-c1" },
        )
        const afterSpam = Option.getOrThrow(yield* queries.getArticleHeight("cultivar"))
        expect(afterSpam.minimumCm).toBe(10)
        expect(afterSpam.maximumCm).toBe(20)
        expect(afterSpam.sources.map((s) => s.claimId)).toEqual(["import-A"])

        // 4. Moderator settles KEEP -> B restored with zero re-import!
        yield* runtime.append(
          WikiDepots.ClaimReportSettled,
          {
            reportIds: ["rep-q1", "rep-c1"],
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B",
              property: "height",
              valueKey: valueKeyB,
            },
            verdict: "KEEP",
            note: null,
            authorIds: [],
            settledByPersonId: "mod",
            settledAtMs: 4_000,
          },
          { commandId: "settle-keep" },
        )
        const afterKeep = Option.getOrThrow(yield* queries.getArticleHeight("cultivar"))
        expect(afterKeep.minimumCm).toBe(10)
        expect(afterKeep.maximumCm).toBe(40)
        expect(afterKeep.sources.map((s) => s.claimId)).toEqual(["import-A", "import-B"])

        // 5. Re-reporting B with ALREADY-SETTLED reason SPAM does NOT re-hide it!
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-c2",
            articleId: "cultivar",
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B",
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "SPAM",
            note: null,
            reporterId: "reporter",
            reportedAtMs: 5_000,
          },
          { commandId: "rep-c2" },
        )
        const afterDuplicateReason = Option.getOrThrow(yield* queries.getArticleHeight("cultivar"))
        expect(afterDuplicateReason.maximumCm).toBe(40)

        // 6. Reporting B with a NEW conduct reason (DANGEROUS) DOES re-hide it!
        yield* runtime.append(
          WikiDepots.ClaimReported,
          {
            reportId: "rep-c3",
            articleId: "cultivar",
            target: {
              _tag: "OBSERVATION_VALUE",
              observationId: "B",
              property: "height",
              valueKey: valueKeyB,
            },
            reason: "DANGEROUS",
            note: null,
            reporterId: "reporter",
            reportedAtMs: 6_000,
          },
          { commandId: "rep-c3" },
        )
        const afterNewReason = Option.getOrThrow(yield* queries.getArticleHeight("cultivar"))
        expect(afterNewReason.maximumCm).toBe(20)
        expect(afterNewReason.sources.map((s) => s.claimId)).toEqual(["import-A"])

        // 7. Blocking the reporter invalidates their open DANGEROUS report and restores B!
        yield* runtime.append(
          WikiDepots.PersonStandingDecided,
          {
            personId: "reporter",
            decision: "BLOCK",
            settlesReportIds: [],
            reason: "report abuse",
            decidedByPersonId: "mod",
            decidedAtMs: 7_000,
          },
          { commandId: "block-reporter" },
        )
        const afterBlockReporter = Option.getOrThrow(yield* queries.getArticleHeight("cultivar"))
        expect(afterBlockReporter.maximumCm).toBe(40)
        expect(afterBlockReporter.sources.map((s) => s.claimId)).toEqual(["import-A", "import-B"])
      }),
    )
  })

  it("retracts and restores contributor claims across many articles + cultivar children when vouch is withdrawn or person is blocked", async () => {
    const wiki = createWikiModule()
    const mod = await Effect.runPromise(wiki.moduleEffect)
    const runtime = await Effect.runPromise(createRamaRuntime(mod, makeMemoryStorage()))
    const queries = makeWikiQueries(runtime)

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "voucher", signedUpAtMs: 1_000, bootstrapVouched: true },
          { commandId: "s-voucher" },
        )
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "alice", signedUpAtMs: 1_000 },
          { commandId: "s-alice" },
        )

        // Alice (UNVOUCHED) submits heights on parent species + 3 other articles + cultivar child.
        for (const [idx, articleId] of ["species-1", "species-2", "species-3"].entries()) {
          yield* runtime.append(
            WikiDepots.HeightClaim,
            {
              claimId: `alice-h-${idx}`,
              articleId,
              minimumCm: 100,
              maximumCm: 300,
              provenance: { _tag: "CONTRIBUTOR", personId: "alice" },
              context: null,
            },
            { commandId: `ah-${idx}` },
          )
        }
        // Cultivar child has an external observation + points to species-1 as cultivar parent!
        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "ext-cultivar",
            articleId: "cultivar-1",
            minimumCm: 80,
            maximumCm: 140,
            provenance: {
              _tag: "EXTERNAL_PROVIDER",
              provider: "Syntropedia",
              observationId: "obs-cult",
              valueKey: "Syntropedia/cultivar-1/height/80-140",
            },
            context: null,
            cultivarParentArticleId: "species-1",
          },
          { commandId: "ch-1" },
        )

        // While UNVOUCHED, none of Alice's claims reach public summaries, and cultivar has no parentRange!
        expect(Option.isNone(yield* queries.getArticleHeight("species-1"))).toBe(true)
        expect(Option.isNone(yield* queries.getArticleHeight("species-2"))).toBe(true)
        const cultUnvouched = Option.getOrThrow(yield* queries.getArticleHeight("cultivar-1"))
        expect(cultUnvouched.parentRange).toBeNull()

        // Guarded VouchForPerson vouches Alice -> all 3 species + cultivar parentRange appear immediately!
        yield* runtime.runGuardedCommand(
          wiki.commands.VouchForPerson,
          {
            voucherId: "voucher",
            vouchedPersonId: "alice",
            reason: "agroforestry workshop",
            commandId: "vouch-alice-1",
          },
          { nowMs: 10_000 },
        )
        expect(Option.getOrThrow(yield* queries.getArticleHeight("species-1")).maximumCm).toBe(300)
        expect(Option.getOrThrow(yield* queries.getArticleHeight("species-3")).maximumCm).toBe(300)
        const cultVouched = Option.getOrThrow(yield* queries.getArticleHeight("cultivar-1"))
        expect(cultVouched.parentRange).toEqual({
          parentArticleId: "species-1",
          minimumCm: 100,
          maximumCm: 300,
        })

        // Second vouch in same 14-day window MUST be rejected by VouchForPerson allowance!
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "bob", signedUpAtMs: 11_000 },
          { commandId: "s-bob" },
        )
        const overAllowance = yield* runtime
          .runGuardedCommand(
            wiki.commands.VouchForPerson,
            {
              voucherId: "voucher",
              vouchedPersonId: "bob",
              reason: "another friend",
              commandId: "vouch-bob-fail",
            },
            { nowMs: 12_000 },
          )
          .pipe(Effect.result)
        expect(overAllowance._tag).toBe("Failure")
        if (overAllowance._tag === "Failure") {
          expect(overAllowance.failure).toBeInstanceOf(CommandRejectedError)
        }

        // Voucher withdraws vouch -> Alice reverts to UNVOUCHED; ALL 3 articles + cultivar parentRange retract!
        yield* runtime.append(
          WikiDepots.VouchWithdrawn,
          {
            voucherId: "voucher",
            vouchedPersonId: "alice",
            reason: "unsure",
            withdrawnAtMs: 20_000,
          },
          { commandId: "withdraw-alice" },
        )
        expect(Option.isNone(yield* queries.getArticleHeight("species-1"))).toBe(true)
        expect(Option.isNone(yield* queries.getArticleHeight("species-2"))).toBe(true)
        expect(Option.isNone(yield* queries.getArticleHeight("species-3"))).toBe(true)
        expect(Option.getOrThrow(yield* queries.getArticleHeight("cultivar-1")).parentRange).toBeNull()

        // Anti-gaming: withdrawing does NOT reset voucher's 14-day allowance!
        const afterWithdrawAttempt = yield* runtime
          .runGuardedCommand(
            wiki.commands.VouchForPerson,
            {
              voucherId: "voucher",
              vouchedPersonId: "bob",
              reason: "trying after withdraw",
              commandId: "vouch-bob-fail-2",
            },
            { nowMs: 21_000 },
          )
          .pipe(Effect.result)
        expect(afterWithdrawAttempt._tag).toBe("Failure")

        // Post-withdrawal block does NOT count against voucher (withdrawn before block)!
        yield* runtime.append(
          WikiDepots.PersonStandingDecided,
          {
            personId: "alice",
            decision: "BLOCK",
            settlesReportIds: [],
            reason: "late block",
            decidedByPersonId: "mod",
            decidedAtMs: 30_000,
          },
          { commandId: "block-alice-late" },
        )
        const voucherRecords = Option.getOrThrow(
          yield* runtime.read(WikiPStates.VoucherRecordsByPersonId, "voucher"),
        )
        expect(voucherRecords[0]?.outcome._tag).toBe("WITHDRAWN")
      }),
    )
  })

  it("handles Wikidata/GBIF exclusive ownership, conflicts, automatic handover, reactive fetch triggers, and ArticleDocument assembly", async () => {
    const fetchedWikidata: string[] = []
    const fetchedGbif: string[] = []

    const providers: ExternalDataProviders = {
      fetchWikidataEntity: ({ wikidataId }) => {
        fetchedWikidata.push(wikidataId)
        if (wikidataId === "Q404") return Effect.fail({ kind: "NOT_FOUND" })
        return Effect.succeed({
          lastrevid: 999,
          labels: { pt: "Acácia-mimosa", en: "Silver wattle" },
          gbifTaxonIds: ["8P4G"],
        })
      },
      fetchGbifTaxonMetadata: ({ taxonId }) => {
        fetchedGbif.push(taxonId)
        return Effect.succeed({
          scientificName: "Acacia dealbata",
          taxonRank: "SPECIES",
          classification: [
            { taxonId: "FAB", scientificName: "Fabaceae", taxonRank: "FAMILY" },
            { taxonId: "8P4G", scientificName: "Acacia dealbata", taxonRank: "SPECIES" },
          ],
          vernacularNames: [{ vernacularName: "Mimosa", language: "pt" }],
        })
      },
    }

    const wiki = createWikiModule(providers)
    const mod = await Effect.runPromise(wiki.moduleEffect)
    const runtime = await Effect.runPromise(createRamaRuntime(mod, makeMemoryStorage()))
    const queries = makeWikiQueries(runtime)

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "curator", signedUpAtMs: 1_000, bootstrapVouched: true },
          { commandId: "s-curator" },
        )

        // Article 1 and Article 2 both claim Q161254 -> Article 1 wins (earliest), conflict recorded!
        yield* runtime.append(
          WikiDepots.WikidataIdClaim,
          {
            claimId: "wd-c1",
            articleId: "acacia-1",
            wikidataId: "Q161254",
            provenance: { _tag: "CONTRIBUTOR", personId: "curator" },
            claimedAtMs: 2_000,
          },
          { commandId: "wd-c1" },
        )
        yield* runtime.append(
          WikiDepots.WikidataIdClaim,
          {
            claimId: "wd-c2",
            articleId: "acacia-2",
            wikidataId: "Q161254",
            provenance: { _tag: "CONTRIBUTOR", personId: "curator" },
            claimedAtMs: 3_000,
          },
          { commandId: "wd-c2" },
        )

        const selected = Option.getOrThrow(
          yield* runtime.read(WikiPStates.ArticlesByWikidataId, "Q161254"),
        )
        expect(selected.articleId).toBe("acacia-1")

        const conflict = Option.getOrThrow(
          yield* runtime.read(WikiPStates.WikidataIdConflicts, "Q161254"),
        )
        expect(conflict.conflicting.map((c) => c.articleId)).toEqual(["acacia-2"])

        const queueWithConflict = yield* queries.getModerationQueue()
        expect(queueWithConflict.some((i) => i._tag === "WIKIDATA_ID_CONFLICT")).toBe(true)

        // Rejecting wd-c1 hands Q161254 cleanly to acacia-2 and clears the conflict!
        yield* runtime.append(
          WikiDepots.ClaimEvaluated,
          {
            evaluationId: "ev-1",
            claimId: "wd-c1",
            status: "REJECTED",
            evaluatedByPersonId: "curator",
            evaluatedAtMs: 4_000,
          },
          { commandId: "ev-1" },
        )
        expect(
          Option.getOrThrow(yield* runtime.read(WikiPStates.ArticlesByWikidataId, "Q161254"))
            .articleId,
        ).toBe("acacia-2")
        expect(
          Option.isNone(yield* runtime.read(WikiPStates.WikidataIdConflicts, "Q161254")),
        ).toBe(true)

        // Run outbox triggers: FetchWikidataEntity -> emits WikidataRecordReceived ->
        // SelectGbifTaxonId picks 8P4G from Wikidata -> schedules FetchGbifTaxonData!
        yield* runtime.processTriggers()
        yield* runtime.drain()
        yield* runtime.processTriggers()
        yield* runtime.drain()

        expect(fetchedWikidata).toContain("Q161254")
        expect(fetchedGbif).toContain("8P4G")

        const doc = Option.getOrThrow(yield* queries.getArticleDocument("acacia-2"))
        expect(doc.selectedWikidataId).toBe("Q161254")
        expect(doc.selectedGbifTaxonId).toBe("8P4G")
        expect(doc.taxonomy?.scientificName).toBe("Acacia dealbata")
        expect(doc.names.pt.map((n) => n.value)).toEqual(["Acácia-mimosa", "Mimosa"])
        expect(doc.names.en.map((n) => n.value)).toEqual(["Silver wattle"])

        // Versioned rebuild matches incremental state & does NOT refetch!
        const beforeRebuildWdCount = fetchedWikidata.length
        const rebuilt = yield* runtime.rebuild(2)
        expect(rebuilt.matchesPreviousSnapshot).toBe(true)
        expect(fetchedWikidata.length).toBe(beforeRebuildWdCount)
      }),
    )
  })

  it("computes read-time context affinity from ProfileContexts + PlaceClimateProfiles without hiding context-free claims", async () => {
    const wiki = createWikiModule()
    const mod = await Effect.runPromise(wiki.moduleEffect)
    const runtime = await Effect.runPromise(createRamaRuntime(mod, makeMemoryStorage()))
    const queries = makeWikiQueries(runtime)

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runtime.append(
          WikiDepots.PersonSignedUp,
          { personId: "grower", signedUpAtMs: 1_000, bootstrapVouched: true },
          { commandId: "s-grower" },
        )

        // Two places with different climates & elevation bands
        yield* runtime.append(
          WikiDepots.PlaceClimateProfileComputed,
          {
            placeArticleId: "place-highland",
            dataset: "CHELSA-v2",
            computedAtMs: 1_000,
            annualMeanTemperatureC: 18,
            annualPrecipitationMm: 1400,
            rainfallPattern: "unimodal",
            elevationBands: [
              {
                minimumMeters: 1000,
                maximumMeters: 1500,
                annualMeanTemperatureC: 16,
                annualPrecipitationMm: 1500,
                rainfallPattern: "unimodal",
              },
            ],
          },
          { commandId: "clim-highland" },
        )
        yield* runtime.append(
          WikiDepots.PlaceClimateProfileComputed,
          {
            placeArticleId: "place-lowland",
            dataset: "CHELSA-v2",
            computedAtMs: 1_000,
            annualMeanTemperatureC: 27,
            annualPrecipitationMm: 2200,
            rainfallPattern: "bimodal",
            elevationBands: [],
          },
          { commandId: "clim-lowland" },
        )

        // Reader lives in highland at 1200 m; grower A is also highland 1150 m; grower B is lowland 100 m
        yield* runtime.append(
          WikiDepots.ProfileContextRecorded,
          {
            _tag: "ADDED",
            profileContextId: "ctx-reader",
            personId: "reader",
            label: "My farm",
            visibility: "PUBLIC",
            dimensions: [
              {
                _tag: "LOCATION",
                placeArticleId: "place-highland",
                ancestorPlaceArticleIds: ["brazil"],
                elevation: { _tag: "DECLARED", meters: 1200 },
              },
            ],
          },
          { commandId: "ctx-reader" },
        )
        yield* runtime.append(
          WikiDepots.ProfileContextRecorded,
          {
            _tag: "ADDED",
            profileContextId: "ctx-near",
            personId: "grower",
            label: "Highland plot",
            visibility: "PUBLIC",
            dimensions: [
              {
                _tag: "LOCATION",
                placeArticleId: "place-highland",
                ancestorPlaceArticleIds: ["brazil"],
                elevation: { _tag: "MEASURED", source: "DEM", meters: 1150 },
              },
            ],
          },
          { commandId: "ctx-near" },
        )
        yield* runtime.append(
          WikiDepots.ProfileContextRecorded,
          {
            _tag: "ADDED",
            profileContextId: "ctx-far",
            personId: "grower",
            label: "Lowland plot",
            visibility: "PUBLIC",
            dimensions: [
              {
                _tag: "LOCATION",
                placeArticleId: "place-lowland",
                ancestorPlaceArticleIds: ["brazil"],
                elevation: { _tag: "DECLARED", meters: 100 },
              },
            ],
          },
          { commandId: "ctx-far" },
        )

        // Add far claim first, context-free second, near claim last!
        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "hc-far",
            articleId: "coffee",
            minimumCm: 200,
            maximumCm: 350,
            provenance: { _tag: "CONTRIBUTOR", personId: "grower" },
            context: { _tag: "PROFILE_CONTEXT", profileContextId: "ctx-far" },
          },
          { commandId: "hc-far" },
        )
        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "hc-none",
            articleId: "coffee",
            minimumCm: 150,
            maximumCm: 250,
            provenance: { _tag: "CONTRIBUTOR", personId: "grower" },
            context: null,
          },
          { commandId: "hc-none" },
        )
        yield* runtime.append(
          WikiDepots.HeightClaim,
          {
            claimId: "hc-near",
            articleId: "coffee",
            minimumCm: 180,
            maximumCm: 280,
            provenance: { _tag: "CONTRIBUTOR", personId: "grower" },
            context: { _tag: "PROFILE_CONTEXT", profileContextId: "ctx-near" },
          },
          { commandId: "hc-near" },
        )

        const result = Option.getOrThrow(
          yield* queries.getArticleHeightsForReader({
            articleId: "coffee",
            readerProfileContextId: "ctx-reader",
          }),
        )

        // Ranked: near first, far second, context-free last (never hidden!)
        expect(result.rankedContributions.map((r) => r.contribution.claimId)).toEqual([
          "hc-near",
          "hc-far",
          "hc-none",
        ])
        expect(
          result.rankedContributions[0]?.comparisons.some((c) =>
            c.explanation.includes("same rainfall pattern"),
          ),
        ).toBe(true)
        expect(result.rankedContributions[2]?.hasContextMatch).toBe(false)
      }),
    )
  })
})
