import { describe, expect, it } from "@effect/vitest"
import { Array as EffectArray, DateTime, Effect, Option, Schema } from "effect"
import * as Arbitrary from "effect/Arbitrary"

import {
  ArticlePath,
  ClaimAdded,
  ClaimData,
  ClaimId,
  EntityObservedId,
  ExternalDataObserved,
  ExternalObservationId,
  ExternalObservationOutcome,
  ExternalProvider,
  FiniteNumberRange,
  GbifTaxonId,
  NonEmptyTrimmedString,
  ObservedProviderData,
  ProfileId,
  SyntropediaPlantId,
  TiptapDocument,
  UrlAsString,
  WikiArticleId,
  WikidataId,
  computeIncrementalArticleTextUpdate,
  decodeClaimAdded,
  decodeExternalDataObserved,
  encodeClaimEventInsert,
  encodeExternalObservationInsert,
  extractLocalizedNames,
  extractPruningResponses,
  extractScientificNames,
  formatEntityObservedId,
  projectArticleText,
  resolveExternalIdsForArticle,
  selectLatestObservationRowsByEntity,
  type ExternalDataObservationWithCreatedAt,
} from "../src/index.js"

const nextUuid = (): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  const hex = EffectArray.map(EffectArray.fromIterable(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("")

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const makeTiptapParagraphDoc = (text: string): TiptapDocument =>
  Schema.decodeSync(TiptapDocument)({
    type: "doc",
    version: 1,
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text }],
      },
    ],
  })

const ObservationSample = Schema.Struct({
  entityIndex: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
  provider: ExternalProvider,
  createdAtMs: Schema.Int.check(
    Schema.isBetween({ minimum: 1_700_000_000_000, maximum: 1_700_010_000_000 }),
  ),
  observedAtMs: Schema.Int.check(
    Schema.isBetween({ minimum: 1_700_000_000_000, maximum: 1_700_010_000_000 }),
  ),
  sequenceId: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9999 })),
})

const ObservationSamples = Schema.Array(ObservationSample).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(25),
)

describe("claims-domain schemas and projections", () => {
  it.effect("round-trips generated FiniteNumberRange instances and preserves bound ordering", () =>
    Effect.gen(function* () {
      const rangeArbitrary = Arbitrary.schema(
        Schema.Struct({
          first: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
          second: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
        }),
      )

      const checkResult = yield* Arbitrary.checkEffect(rangeArbitrary, ({ first, second }) => {
        const minVal = Math.min(first, second)
        const maxVal = Math.max(first, second)

        const decoded = Schema.decodeSync(FiniteNumberRange)({
          minimum: minVal,
          maximum: maxVal,
        })

        const roundTrip = Schema.decodeSync(FiniteNumberRange)(
          Schema.encodeSync(FiniteNumberRange)(decoded),
        )

        return Option.getOrThrow(roundTrip.minimum) <= Option.getOrThrow(roundTrip.maximum)
      })

      expect(checkResult._tag).toBe("Passed")
    }),
  )

  it.effect("retains only the latest external observation per entityObservedId by $createdAt", () =>
    Effect.gen(function* () {
      const samplesArbitrary = Arbitrary.schema(ObservationSamples)

      const checkResult = yield* Arbitrary.checkEffect(samplesArbitrary, (samples) => {
        const rows: ReadonlyArray<ExternalDataObservationWithCreatedAt> = EffectArray.map(
          samples,
          (sample) => ({
            id: `row-${sample.sequenceId}`,
            observationId: `00000000-0000-7000-8000-${String(sample.sequenceId).padStart(12, "0")}`,
            articleId: `00000000-0000-7000-8000-00000000000${sample.entityIndex}`,
            provider: sample.provider,
            entityObservedId: `${sample.entityIndex}:${sample.provider}`,
            observedAtMs: sample.observedAtMs,
            outcomeJson: {},
            $createdAt: DateTime.toDateUtc(DateTime.makeUnsafe(sample.createdAtMs)),
          }),
        )

        const selected = selectLatestObservationRowsByEntity(rows)

        const distinctEntities = EffectArray.dedupe(
          EffectArray.map(rows, (row) => row.entityObservedId),
        )

        if (selected.length !== distinctEntities.length) {
          return false
        }

        return EffectArray.every(selected, (winner) => {
          const matchingAll = EffectArray.filter(
            rows,
            (candidate) => candidate.entityObservedId === winner.entityObservedId,
          )

          const winnerTs = winner.$createdAt ? winner.$createdAt.getTime() : winner.observedAtMs

          return EffectArray.every(matchingAll, (candidate) => {
            const candidateTs = candidate.$createdAt
              ? candidate.$createdAt.getTime()
              : candidate.observedAtMs

            return winnerTs >= candidateTs
          })
        })
      })

      expect(checkResult._tag).toBe("Passed")
    }),
  )

  it.effect("round-trips ClaimAdded and ExternalDataObserved through Jazz row codecs", () =>
    Effect.gen(function* () {
      const articleId = yield* Schema.decodeEffect(WikiArticleId)(nextUuid())
      const profileId = yield* Schema.decodeEffect(ProfileId)(nextUuid())
      const claimId = yield* Schema.decodeEffect(ClaimId)(nextUuid())

      const note = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
        "Observado em sistema agroflorestal",
      )

      const claimedAt = DateTime.makeUnsafe(1_735_000_000_000)

      const claim = ClaimAdded.make({
        claimId,
        articleId,
        claimType: "STRATUM",
        authorProfileId: Option.some(profileId),
        claimedAt,
        context: Option.none(),
        note: Option.some(note),
        data: ClaimData.cases.STRATUM.make({ value: "EMERGENT" }),
      })

      const insertPayload = yield* encodeClaimEventInsert(claim)

      const roundTrippedClaim = yield* decodeClaimAdded({
        id: "row-1",
        ...insertPayload,
        authorProfileId: insertPayload.authorProfileId ?? null,
        contextJson: insertPayload.contextJson ?? null,
        note: insertPayload.note ?? null,
      })

      expect(roundTrippedClaim.claimId).toBe(claimId)
      expect(roundTrippedClaim.data).toEqual(claim.data)

      const observationId = yield* Schema.decodeEffect(ExternalObservationId)(nextUuid())
      const wikidataId = yield* Schema.decodeEffect(WikidataId)("Q171076")
      const gbifId = yield* Schema.decodeEffect(GbifTaxonId)("2947261")

      const sourceUrl = yield* Schema.decodeEffect(UrlAsString)(
        "https://www.wikidata.org/wiki/Q171076",
      )

      const ptLabel = yield* Schema.decodeEffect(NonEmptyTrimmedString)("Gliricidia")
      const taxonName = yield* Schema.decodeEffect(NonEmptyTrimmedString)("Gliricidia sepium")

      const observation = ExternalDataObserved.make({
        observationId,
        articleId,
        provider: "WIKIDATA",
        entityObservedId: formatEntityObservedId({ articleId, provider: "WIKIDATA" }),
        observedAt: claimedAt,
        outcome: ExternalObservationOutcome.cases.SUCCESS.make({
          data: ObservedProviderData.cases.WIKIDATA.make({
            payload: {
              wikidataId,
              revisionId: 123,
              sourceUrl,
              labels: { pt: ptLabel },
              descriptions: {},
              taxonNames: [taxonName],
              gbifTaxonIds: [gbifId],
              wikipediaUrls: {},
              imageFilenames: [],
            },
          }),
        }),
      })

      const obsInsert = yield* encodeExternalObservationInsert(observation)

      const roundTrippedObs = yield* decodeExternalDataObserved({
        id: "obs-1",
        ...obsInsert,
      })

      const expectedEntityId = yield* Schema.decodeEffect(EntityObservedId)(`${articleId}:WIKIDATA`)

      expect(roundTrippedObs.observationId).toBe(observationId)
      expect(roundTrippedObs.entityObservedId).toBe(expectedEntityId)
    }),
  )

  it("reconstructs incremental ARTICLE_TEXT Loro updates in chronological order", () => {
    const articleId = Schema.decodeSync(WikiArticleId)(nextUuid())
    const userA = Schema.decodeSync(ProfileId)(nextUuid())
    const userB = Schema.decodeSync(ProfileId)(nextUuid())

    const firstDoc = makeTiptapParagraphDoc("Gliricidia sepium fixes nitrogen.")
    const firstUpdate = Option.getOrThrow(computeIncrementalArticleTextUpdate([], firstDoc))

    const secondDoc = makeTiptapParagraphDoc(
      "Gliricidia sepium fixes nitrogen and regrows quickly.",
    )

    const secondUpdate = Option.getOrThrow(
      computeIncrementalArticleTextUpdate([firstUpdate], secondDoc),
    )

    const claims: ReadonlyArray<ClaimAdded> = [
      ClaimAdded.make({
        claimId: Schema.decodeSync(ClaimId)(nextUuid()),
        articleId,
        claimType: "ARTICLE_TEXT",
        authorProfileId: Option.some(userB),
        claimedAt: DateTime.makeUnsafe(1_735_000_020_000),
        context: Option.none(),
        note: Option.none(),
        data: ClaimData.cases.ARTICLE_TEXT.make({
          language: "en",
          loroUpdate: secondUpdate,
        }),
      }),
      ClaimAdded.make({
        claimId: Schema.decodeSync(ClaimId)(nextUuid()),
        articleId,
        claimType: "ARTICLE_TEXT",
        authorProfileId: Option.some(userA),
        claimedAt: DateTime.makeUnsafe(1_735_000_010_000),
        context: Option.none(),
        note: Option.none(),
        data: ClaimData.cases.ARTICLE_TEXT.make({
          language: "en",
          loroUpdate: firstUpdate,
        }),
      }),
    ]

    const projected = Option.getOrThrow(projectArticleText(claims, "en"))
    expect(projected.plainText).toBe("Gliricidia sepium fixes nitrogen and regrows quickly.")
    expect(projected.claimCount).toBe(2)
    expect(projected.contributorIds).toEqual([userA, userB])
  })

  it("merges community claims with external data and resolves GBIF ID fallback from Wikidata P846", () => {
    const articleId = Schema.decodeSync(WikiArticleId)(nextUuid())
    const profileId = Schema.decodeSync(ProfileId)(nextUuid())
    const wikidataId = Schema.decodeSync(WikidataId)("Q171076")
    const gbifFallbackId = Schema.decodeSync(GbifTaxonId)("2947261")
    const explicitGbifId = Schema.decodeSync(GbifTaxonId)("9999999")
    const syntropediaId = Schema.decodeSync(SyntropediaPlantId)("101")
    const ptName = Schema.decodeSync(NonEmptyTrimmedString)("Gliricídia")
    const sciName = Schema.decodeSync(NonEmptyTrimmedString)("Gliricidia sepium")
    const wikidataUrl = Schema.decodeSync(UrlAsString)("https://www.wikidata.org/wiki/Q171076")
    const ts = DateTime.makeUnsafe(1_735_000_000_000)

    const claims: ReadonlyArray<ClaimAdded> = [
      ClaimAdded.make({
        claimId: Schema.decodeSync(ClaimId)(nextUuid()),
        articleId,
        claimType: "NAME",
        authorProfileId: Option.some(profileId),
        claimedAt: ts,
        context: Option.none(),
        note: Option.none(),
        data: ClaimData.cases.NAME.make({
          language: "pt",
          value: ptName,
          gender: Option.some("FEMALE"),
        }),
      }),
      ClaimAdded.make({
        claimId: Schema.decodeSync(ClaimId)(nextUuid()),
        articleId,
        claimType: "PRUNING_RESPONSE",
        authorProfileId: Option.some(profileId),
        claimedAt: ts,
        context: Option.none(),
        note: Option.none(),
        data: ClaimData.cases.PRUNING_RESPONSE.make({
          value: "GOOD",
          seasonNote: Option.none(),
        }),
      }),
      ClaimAdded.make({
        claimId: Schema.decodeSync(ClaimId)(nextUuid()),
        articleId,
        claimType: "WIKIDATA_ID",
        authorProfileId: Option.some(profileId),
        claimedAt: ts,
        context: Option.none(),
        note: Option.none(),
        data: ClaimData.cases.WIKIDATA_ID.make({ wikidataId }),
      }),
      ClaimAdded.make({
        claimId: Schema.decodeSync(ClaimId)(nextUuid()),
        articleId,
        claimType: "SYNTROPEDIA_PLANT_ID",
        authorProfileId: Option.some(profileId),
        claimedAt: ts,
        context: Option.none(),
        note: Option.none(),
        data: ClaimData.cases.SYNTROPEDIA_PLANT_ID.make({ syntropediaPlantId: syntropediaId }),
      }),
    ]

    const observations: ReadonlyArray<ExternalDataObserved> = [
      ExternalDataObserved.make({
        observationId: Schema.decodeSync(ExternalObservationId)(nextUuid()),
        articleId,
        provider: "WIKIDATA",
        entityObservedId: formatEntityObservedId({ articleId, provider: "WIKIDATA" }),
        observedAt: ts,
        outcome: ExternalObservationOutcome.cases.SUCCESS.make({
          data: ObservedProviderData.cases.WIKIDATA.make({
            payload: {
              wikidataId,
              revisionId: 42,
              sourceUrl: wikidataUrl,
              labels: { pt: ptName },
              descriptions: {},
              taxonNames: [sciName],
              gbifTaxonIds: [gbifFallbackId],
              wikipediaUrls: {},
              imageFilenames: [],
            },
          }),
        }),
      }),
    ]

    const names = extractLocalizedNames({
      claims,
      observations,
      preferredLanguage: "pt",
    })

    expect(names).toHaveLength(1)
    expect(names[0].sources).toHaveLength(2)

    const sciNames = extractScientificNames(claims, observations)
    expect(EffectArray.map(sciNames, (entry) => entry.value)).toEqual(["Gliricidia sepium"])

    const pruning = extractPruningResponses(claims, observations)
    expect(pruning[0].response).toBe("GOOD")

    const idsWithFallback = resolveExternalIdsForArticle({ articleId, claims, observations })
    expect(idsWithFallback.gbifTaxonId).toEqual(Option.some(gbifFallbackId))

    const overriddenIds = resolveExternalIdsForArticle({
      articleId,
      claims: [
        ...claims,
        ClaimAdded.make({
          claimId: Schema.decodeSync(ClaimId)(nextUuid()),
          articleId,
          claimType: "GBIF_TAXON_ID",
          authorProfileId: Option.some(profileId),
          claimedAt: ts,
          context: Option.none(),
          note: Option.none(),
          data: ClaimData.cases.GBIF_TAXON_ID.make({ taxonId: explicitGbifId }),
        }),
      ],
      observations,
    })

    expect(overriddenIds.gbifTaxonId).toEqual(Option.some(explicitGbifId))
    expect(Schema.decodeSync(ArticlePath)("gliricidia-sepium")).toBe("gliricidia-sepium")
  })
})
