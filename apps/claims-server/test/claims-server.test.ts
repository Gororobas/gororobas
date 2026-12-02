import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import {
  ArticleKind,
  ClaimData,
  ClaimsArticleNotFoundError,
  ClaimsRateLimitExceededError,
  ClaimsUnauthorizedError,
  CreateArticleInput,
  CreateClaimInput,
  NonEmptyTrimmedString,
  ProfileId,
  ProfileRecord,
  SignUpProfileInput,
  SupportedLanguage,
  SyntropediaPlantId,
  WikidataId,
  extractLocalizedNames,
  extractTaxonomy,
  insertProfile,
  queryArticleClaims,
  queryLatestArticleObservations,
} from "@gororobas/claims-domain"
import { Array as EffectArray, Effect, Layer, Option, Order, Schema } from "effect"
import { HttpClient, HttpClientResponse, HttpServerRequest } from "effect/http"
import { JazzBackend } from "jazz-tools/effect/backend"

import { AuthService } from "../src/auth/auth-service.js"
import { SessionStoreService } from "../src/auth/session-store-service.js"
import { ClaimsWriteService } from "../src/claims/claims-write-service.js"
import { ClaimsServerConfig } from "../src/config/server-config.js"
import { ExternalDataService } from "../src/external-data/external-data-service.js"
import { FetchArticleExternalData } from "../src/external-data/workflow.js"
import { IdGenLive } from "../src/id-gen-live.js"
import { JazzBackendMemoryTest } from "../src/jazz/jazz-runtime-service.js"
import { ArticlesByPathService } from "../src/lenses/articles-by-path-service.js"
import { ExternalIdsService } from "../src/lenses/external-ids-service.js"
import { ClaimsServerAppServicesLive } from "../src/server-layers.js"

const decodeText = Schema.decodeSync(NonEmptyTrimmedString)

const decodeProfileId = Schema.decodeSync(ProfileId)

const decodeWikidataId = Schema.decodeSync(WikidataId)

const decodeSyntropediaPlantId = Schema.decodeSync(SyntropediaPlantId)

const gliricidiaWikidataPayload = {
  entities: {
    Q159803: {
      id: "Q159803",
      lastrevid: 987654,
      labels: {
        pt: { language: "pt", value: "Gliricídia" },
        en: { language: "en", value: "Quickstick" },
      },
      descriptions: {
        pt: { language: "pt", value: "Espécie de leguminosa arbórea" },
      },
      claims: {
        P225: [
          {
            rank: "normal",
            mainsnak: {
              snaktype: "value",
              datavalue: { type: "string", value: "Gliricidia sepium" },
            },
          },
        ],
        P846: [
          {
            rank: "normal",
            mainsnak: {
              snaktype: "value",
              datavalue: { type: "string", value: "5354111" },
            },
          },
        ],
      },
      sitelinks: {
        ptwiki: {
          site: "ptwiki",
          url: "https://pt.wikipedia.org/wiki/Gliricidia_sepium",
        },
      },
    },
  },
}

const gbifMatchPayload = {
  acceptedUsage: { key: "3FW5S" },
}

const gbifInfoPayload = {
  scientificName: "Gliricidia sepium (Jacq.) Walp.",
  taxonRank: "species",
  classification: [
    { scientificName: "Plantae", taxonRank: "kingdom", taxonID: "P" },
    { scientificName: "Fabaceae", taxonRank: "family", taxonID: "FAB" },
    { scientificName: "Gliricidia", taxonRank: "genus", taxonID: "GLI" },
    { scientificName: "Gliricidia sepium", taxonRank: "species", taxonID: "3FW5S" },
  ],
  vernacularNames: [{ vernacularName: "Mata-ratón", language: "es" }],
}

const gbifOccurrencesPayload = {
  results: [
    {
      key: 4041,
      media: [
        {
          type: "StillImage",
          identifier: "https://images.example.org/gliricidia-leaf.jpg",
          creator: "Maria Botanica",
          license: "CC-BY-4.0",
        },
      ],
    },
  ],
}

const resolveStubPayload = (url: string) => {
  if (url.includes("wikidata.org")) {
    return gliricidiaWikidataPayload
  }

  if (url.includes("/v2/species/match")) {
    return gbifMatchPayload
  }

  if (url.includes("/v1/occurrence/search")) {
    return gbifOccurrencesPayload
  }

  return gbifInfoPayload
}

const stubExternalHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(request, Response.json(resolveStubPayload(request.url))),
    ),
  ),
)

const makeServerTestLayer = () => {
  const infraLayer = Layer.mergeAll(NodeServices.layer, IdGenLive, stubExternalHttpLayer).pipe(
    Layer.provideMerge(ClaimsServerConfig.layer.pipe(Layer.provide(NodeServices.layer))),
  )

  const jazzLayer = JazzBackendMemoryTest.pipe(
    Layer.provideMerge(SessionStoreService.layer),
    Layer.provideMerge(infraLayer),
  )

  return ClaimsServerAppServicesLive.pipe(Layer.provideMerge(jazzLayer))
}

const seedPersonaProfile = Effect.fn("Test.seedPersonaProfile")(function* (params: {
  readonly profileId: ProfileId
  readonly handle: NonEmptyTrimmedString
  readonly name: NonEmptyTrimmedString
}) {
  const jazzBackend = yield* JazzBackend
  const authorityDb = yield* jazzBackend.authority

  const profile = ProfileRecord.make({
    profileId: params.profileId,
    handle: params.handle,
    name: params.name,
    bio: Option.none(),
    location: Schema.decodeOption(NonEmptyTrimmedString)("Bahia, BR"),
    photoAssetId: Option.none(),
  })

  return yield* insertProfile(authorityDb, profile)
})

const angieProfileId = decodeProfileId("01900000-0000-7000-8000-000000000101")

const henriqueProfileId = decodeProfileId("01900000-0000-7000-8000-000000000102")

const nataliaProfileId = decodeProfileId("01900000-0000-7000-8000-000000000103")

const angieHandle = decodeText("angie")

const angieName = decodeText("Angie")

const henriqueHandle = decodeText("henrique")

const henriqueName = decodeText("Henrique")

const nataliaHandle = decodeText("natalia10")

const nataliaName = decodeText("Natalia")

const newcomerHandle = decodeText("agro-newcomer")

const newcomerName = decodeText("Nova Contribuidora")

const duplicateHandle = decodeText("Angie")

const duplicateName = decodeText("Duplicate")

const guanduHandle = decodeText("guandu-test")

const guanduName = decodeText("Feijão-guandu")

const guanduScientificName = decodeText("Cajanus cajan")

const gliricidiaHandle = decodeText("gliricidia")

const gliricidiaNameEs = decodeText("Madre de Cacao")

const gliricidiaWikidataId = decodeWikidataId("Q159803")

const gliricidiaSyntropediaId = decodeSyntropediaPlantId("153")

const localNamesBatch = Array.from({ length: 18 }, (_, i) => decodeText(`Nome local ${i}`))

describe("claims-server integration", () => {
  it.effect("authenticates seeded personas, allows sign-up, and rejects missing sessions", () =>
    Effect.gen(function* () {
      const auth = yield* AuthService

      const seeded = yield* seedPersonaProfile({
        profileId: angieProfileId,
        handle: angieHandle,
        name: angieName,
      })

      const unauthOutcome = yield* Effect.flip(
        auth.requireProfile(HttpServerRequest.fromWeb(new Request("http://localhost/test"))),
      )

      expect(unauthOutcome).toBeInstanceOf(ClaimsUnauthorizedError)

      const signedIn = yield* auth.signInPersona(seeded.profileId)

      expect(signedIn.setCookieHeader).toContain("gororobas_claims_session=")
      expect(Option.getOrThrow(signedIn.summary.currentProfile).handle).toBe("angie")

      const cookiePair = signedIn.setCookieHeader.split(";")[0] ?? ""

      const verified = yield* auth.requireProfile(
        HttpServerRequest.fromWeb(
          new Request("http://localhost/test", {
            headers: { cookie: cookiePair },
          }),
        ),
      )

      expect(verified.profileId).toBe(seeded.profileId)

      const signedUp = yield* auth.signUpProfile(
        SignUpProfileInput.make({
          handle: newcomerHandle,
          name: newcomerName,
          bio: Option.none(),
          location: Option.none(),
        }),
      )

      expect(signedUp.profile.handle).toBe("agro-newcomer")
      expect(signedUp.setCookieHeader).toContain("gororobas_claims_session=")

      const duplicateError = yield* Effect.flip(
        auth.signUpProfile(
          SignUpProfileInput.make({
            handle: duplicateHandle,
            name: duplicateName,
            bio: Option.none(),
            location: Option.none(),
          }),
        ),
      )

      expect(duplicateError.message).toContain("already registered")
    }).pipe(Effect.provide(makeServerTestLayer())),
  )

  it.effect("enforces 20 claims/minute rate limit and records contributor attribution", () =>
    Effect.gen(function* () {
      const claimsWrite = yield* ClaimsWriteService
      const jazzBackend = yield* JazzBackend
      const authorityDb = yield* jazzBackend.authority

      const author = yield* seedPersonaProfile({
        profileId: henriqueProfileId,
        handle: henriqueHandle,
        name: henriqueName,
      })

      const created = yield* claimsWrite.createArticle({
        authorProfileId: author.profileId,
        webRequest: Option.none(),
        input: CreateArticleInput.make({
          kind: ArticleKind.literals[0],
          legacyHandle: Option.some(guanduHandle),
          initialClaims: [
            ClaimData.cases.NAME.make({
              language: SupportedLanguage.literals[0],
              value: guanduName,
              gender: Option.none(),
            }),
            ClaimData.cases.SCIENTIFIC_NAME.make({
              value: guanduScientificName,
            }),
          ],
        }),
      })

      const articleClaimsBefore = yield* queryArticleClaims(authorityDb, created.article.articleId)

      expect(articleClaimsBefore.length).toBe(2)

      // Initial article creation consumes 2 units; add 18 more claims to hit the 20/min ceiling.
      yield* Effect.forEach(
        localNamesBatch,
        (localName) =>
          claimsWrite.createClaim({
            authorProfileId: author.profileId,
            webRequest: Option.none(),
            input: CreateClaimInput.make({
              articleId: created.article.articleId,
              data: ClaimData.cases.NAME.make({
                language: "pt",
                value: localName,
                gender: Option.none(),
              }),
              context: Option.none(),
              note: Option.none(),
            }),
          }),
        { concurrency: 1 },
      )

      const rateLimited = yield* Effect.flip(
        claimsWrite.createClaim({
          authorProfileId: author.profileId,
          webRequest: Option.none(),
          input: CreateClaimInput.make({
            articleId: created.article.articleId,
            data: ClaimData.cases.PRUNING_RESPONSE.make({
              value: "GOOD",
              seasonNote: Option.none(),
            }),
            context: Option.none(),
            note: Option.none(),
          }),
        }),
      )

      expect(rateLimited).toBeInstanceOf(ClaimsRateLimitExceededError)
    }).pipe(Effect.provide(makeServerTestLayer())),
  )

  it.effect(
    "resolves articles by path/UUID/name and executes Wikidata + P846 GBIF + Syntropedia workflow",
    () =>
      Effect.gen(function* () {
        const claimsWrite = yield* ClaimsWriteService
        const paths = yield* ArticlesByPathService
        const externalIds = yield* ExternalIdsService
        const externalData = yield* ExternalDataService
        const jazzBackend = yield* JazzBackend
        const authorityDb = yield* jazzBackend.authority

        const author = yield* seedPersonaProfile({
          profileId: nataliaProfileId,
          handle: nataliaHandle,
          name: nataliaName,
        })

        const created = yield* claimsWrite.createArticle({
          authorProfileId: author.profileId,
          webRequest: Option.none(),
          input: CreateArticleInput.make({
            kind: ArticleKind.literals[0],
            legacyHandle: Option.some(gliricidiaHandle),
            initialClaims: [
              ClaimData.cases.NAME.make({
                language: "es",
                value: gliricidiaNameEs,
                gender: Option.none(),
              }),
            ],
          }),
        })

        const articleId = created.article.articleId

        yield* claimsWrite.createClaim({
          authorProfileId: author.profileId,
          webRequest: Option.none(),
          input: CreateClaimInput.make({
            articleId,
            data: ClaimData.cases.WIKIDATA_ID.make({
              wikidataId: gliricidiaWikidataId,
            }),
            context: Option.none(),
            note: Option.none(),
          }),
        })

        yield* claimsWrite.createClaim({
          authorProfileId: author.profileId,
          webRequest: Option.none(),
          input: CreateClaimInput.make({
            articleId,
            data: ClaimData.cases.SYNTROPEDIA_PLANT_ID.make({
              syntropediaPlantId: gliricidiaSyntropediaId,
            }),
            context: Option.none(),
            note: Option.none(),
          }),
        })

        const resolvedByHandle = yield* paths.resolvePath("gliricidia")
        const resolvedByUuid = yield* paths.resolvePath(articleId)
        const resolvedByNameSlug = yield* paths.resolvePath("madre-de-cacao")

        expect(resolvedByHandle.articleId).toBe(articleId)
        expect(resolvedByUuid.articleId).toBe(articleId)
        expect(resolvedByNameSlug.articleId).toBe(articleId)

        const missingPathError = yield* Effect.flip(paths.resolvePath("missing-plant-slug"))

        expect(missingPathError).toBeInstanceOf(ClaimsArticleNotFoundError)

        const workflowResult = yield* FetchArticleExternalData.execute({ articleId })

        expect(workflowResult.articleId).toBe(articleId)
        expect(Option.getOrUndefined(workflowResult.externalIds.wikidataId)).toBe("Q159803")
        expect(Option.getOrUndefined(workflowResult.externalIds.gbifTaxonId)).toBe("5354111")
        expect(Option.getOrUndefined(workflowResult.externalIds.syntropediaPlantId)).toBe("153")

        const derivedIds = yield* externalIds.getForArticle(articleId)

        expect(Option.getOrUndefined(derivedIds.gbifTaxonId)).toBe("5354111")

        const latestObservations = yield* queryLatestArticleObservations(authorityDb, articleId)

        const providers = EffectArray.sort(
          EffectArray.map(latestObservations, (obs) => obs.provider),
          Order.String,
        )

        expect(providers).toEqual(["GBIF", "SYNTROPEDIA", "WIKIDATA"])

        const latestClaims = yield* queryArticleClaims(authorityDb, articleId)

        const mergedNames = extractLocalizedNames({
          claims: latestClaims,
          observations: latestObservations,
          preferredLanguage: "pt",
        })

        expect(mergedNames.length).toBeGreaterThan(0)

        const taxonomy = extractTaxonomy(latestObservations)

        expect(taxonomy.classification.length).toBeGreaterThan(0)

        const snapshot = yield* externalData.getArticleExternalData(articleId)

        expect(snapshot.observations.length).toBe(3)
      }).pipe(Effect.provide(makeServerTestLayer())),
  )
})
