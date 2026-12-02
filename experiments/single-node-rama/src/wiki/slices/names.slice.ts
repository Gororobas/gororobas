import { DateTime, Effect, Option } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiDepots } from "../depots.js"
import { WikiPStates } from "../pstates.js"
import {
  type ArticleId,
  type ArticleNamesMap,
  type GbifTaxonMetadataReceivedEvent,
  type SupportedLanguage,
  type TargetKey,
  compareStrings,
  externalNameValueKey,
} from "../schemas.js"

const isHiddenVisibility = (vis: Option.Option<{ readonly _tag: string }>): boolean =>
  Option.isSome(vis) &&
  (vis.value._tag === "HIDDEN_BY_OPEN_REPORT" || vis.value._tag === "HIDDEN_BY_VERDICT")

const normalizeName = (raw: string): string => raw.normalize("NFC").trim().toLowerCase()

/**
 * O(affected) multilingual name consolidation:
 * - Uses subindexed B-tree reverse indexes (`NameClaimsByArticle`, `NameArticlesByAuthor`,
 *   `NameArticlesByTarget`, `GbifObservationsByArticle`) — ZERO `readAll` scans!
 * - Enforces `ClaimVisibilityById` on BOTH contributor claims AND Wikidata labels / GBIF
 *   vernacular names (closing the external-name moderation gap!).
 */
export const ConsolidateArticleNamesStage = defineStage({
  id: "ConsolidateArticleNames",
  kind: "fold",
  version: "2",
  description: "O(affected) multilingual name consolidation with visibility checks on contributor + external names.",
  inputDepots: [WikiDepots.ArticleNameClaim, WikiDepots.WikidataRecordReceived],
  inputPStates: [
    WikiPStates.StandingByPersonId,
    WikiPStates.ClaimVisibilityById,
    WikiPStates.SelectedWikidataByArticle,
    WikiPStates.SelectedGbifByArticle,
    WikiPStates.GbifObservationsByArticle,
  ],
  outputPStates: [
    WikiPStates.NamesByArticleId,
    WikiPStates.NameClaimsByArticle,
    WikiPStates.WikidataLabelsByArticle,
    WikiPStates.NameArticlesByAuthor,
    WikiPStates.NameArticlesByTarget,
  ],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedArticles = new Set<ArticleId>()

      const ordered = ctx.recordsInOrder([
        WikiDepots.ArticleNameClaim,
        WikiDepots.WikidataRecordReceived,
      ])

      for (const item of ordered) {
        if (item.depot === "ArticleNameClaim") {
          const claim = item.record.payload
          affectedArticles.add(claim.articleId)
          yield* ctx.writeSubkey(
            WikiPStates.NameClaimsByArticle,
            claim.articleId,
            claim.claimId,
            claim,
          )
          if (
            claim.provenance._tag === "CONTRIBUTOR" ||
            claim.provenance._tag === "INFERENCE"
          ) {
            yield* ctx.writeSubkey(
              WikiPStates.NameArticlesByAuthor,
              claim.provenance.personId,
              claim.articleId,
              true,
            )
          }
          const targetKey = (
            claim.provenance._tag === "EXTERNAL_PROVIDER"
              ? `obs:${claim.provenance.valueKey}`
              : `claim:${claim.claimId}`
          ) as TargetKey
          yield* ctx.writeSubkey(WikiPStates.NameArticlesByTarget, targetKey, claim.articleId, true)
        } else {
          const rec = item.record.payload
          const articleId = rec.wikidataSelection.articleId
          affectedArticles.add(articleId)
          yield* ctx.write(WikiPStates.WikidataLabelsByArticle, articleId, {
            observationId: rec.observationId,
            wikidataId: rec.wikidataSelection.wikidataId,
            labels: rec.labels,
          })
          // Register external Wikidata label target keys for O(affected) visibility retraction!
          for (const lang of ["pt", "en", "es"] as const) {
            const label = rec.labels[lang]
            if (label !== undefined && normalizeName(label) !== "") {
              const vKey = externalNameValueKey("wikidata", articleId, lang, normalizeName(label))
              yield* ctx.writeSubkey(
                WikiPStates.NameArticlesByTarget,
                `obs:${vKey}` as TargetKey,
                articleId,
                true,
              )
            }
          }
        }
      }

      // Register GBIF vernacular target keys & mark articles affected when GBIF observations arrive
      for (const articleId of ctx.deltaKeys(WikiPStates.GbifObservationsByArticle)) {
        affectedArticles.add(articleId)
        const obsMap = yield* ctx.readPartition(WikiPStates.GbifObservationsByArticle, articleId)
        for (const obs of obsMap.values()) {
          for (const vn of obs.vernacularNames) {
            const lang = vn.language.toLowerCase()
            if (lang === "pt" || lang === "en" || lang === "es") {
              const norm = normalizeName(vn.vernacularName)
              if (norm !== "") {
                const vKey = externalNameValueKey("gbif", articleId, lang, norm)
                yield* ctx.writeSubkey(
                  WikiPStates.NameArticlesByTarget,
                  `obs:${vKey}` as TargetKey,
                  articleId,
                  true,
                )
              }
            }
          }
        }
      }

      // O(affected) fan-out on standing changes
      for (const personId of ctx.deltaKeys(WikiPStates.StandingByPersonId)) {
        const articles = yield* ctx.readPartition(WikiPStates.NameArticlesByAuthor, personId)
        for (const articleId of articles.keys()) affectedArticles.add(articleId)
      }

      // O(affected) fan-out on visibility changes (covers both contributor & external names!)
      for (const targetKey of ctx.deltaKeys(WikiPStates.ClaimVisibilityById)) {
        const articles = yield* ctx.readPartition(WikiPStates.NameArticlesByTarget, targetKey)
        for (const articleId of articles.keys()) affectedArticles.add(articleId)
      }

      // O(affected) fan-out on external ID selection changes
      for (const articleId of ctx.deltaKeys(WikiPStates.SelectedWikidataByArticle)) {
        affectedArticles.add(articleId)
      }
      for (const articleId of ctx.deltaKeys(WikiPStates.SelectedGbifByArticle)) {
        affectedArticles.add(articleId)
      }

      if (affectedArticles.size === 0) return

      for (const articleId of [...affectedArticles].sort(compareStrings)) {
        const claimsMap = yield* ctx.readPartition(WikiPStates.NameClaimsByArticle, articleId)
        const grouped: Record<
          SupportedLanguage,
          Map<
            string,
            {
              value: string
              sources: ArticleNamesMap[SupportedLanguage][number]["sources"][number][]
            }
          >
        > = {
          pt: new Map(),
          en: new Map(),
          es: new Map(),
        }

        const addName = (
          lang: SupportedLanguage,
          value: string,
          source: ArticleNamesMap[SupportedLanguage][number]["sources"][number],
        ) => {
          const norm = normalizeName(value)
          if (norm === "") return
          const bucketMap = grouped[lang]
          const existing = bucketMap.get(norm)
          if (existing === undefined) {
            bucketMap.set(norm, { value: value.trim(), sources: [source] })
          } else {
            existing.sources.push(source)
          }
        }

        // 1. Contributor & inference claims
        for (const claim of claimsMap.values()) {
          if (
            claim.provenance._tag === "CONTRIBUTOR" ||
            claim.provenance._tag === "INFERENCE"
          ) {
            const standing = yield* ctx.read(
              WikiPStates.StandingByPersonId,
              claim.provenance.personId,
            )
            if (Option.isNone(standing) || standing.value._tag !== "VOUCHED") continue
          }
          const targetKey = (
            claim.provenance._tag === "EXTERNAL_PROVIDER"
              ? `obs:${claim.provenance.valueKey}`
              : `claim:${claim.claimId}`
          ) as TargetKey
          const visibility = yield* ctx.read(WikiPStates.ClaimVisibilityById, targetKey)
          if (isHiddenVisibility(visibility)) continue

          addName(claim.language, claim.value, {
            _tag: "ContributorClaim",
            claimId: claim.claimId,
          })
        }

        // 2. Wikidata labels (checked against SelectedWikidataByArticle AND ClaimVisibilityById!)
        const wdLabelsOpt = yield* ctx.read(WikiPStates.WikidataLabelsByArticle, articleId)
        const activeWdOpt = yield* ctx.read(WikiPStates.SelectedWikidataByArticle, articleId)
        if (
          Option.isSome(wdLabelsOpt) &&
          Option.isSome(activeWdOpt) &&
          activeWdOpt.value === wdLabelsOpt.value.wikidataId
        ) {
          for (const lang of ["pt", "en", "es"] as const) {
            const label = wdLabelsOpt.value.labels[lang]
            if (label === undefined || normalizeName(label) === "") continue
            const vKey = externalNameValueKey("wikidata", articleId, lang, normalizeName(label))
            const vis = yield* ctx.read(
              WikiPStates.ClaimVisibilityById,
              `obs:${vKey}` as TargetKey,
            )
            if (isHiddenVisibility(vis)) continue
            addName(lang, label, {
              _tag: "WikidataObservation",
              observationId: wdLabelsOpt.value.observationId,
            })
          }
        }

        // 3. GBIF vernacular names (checked against SelectedGbifByArticle AND ClaimVisibilityById!)
        const activeGbifOpt = yield* ctx.read(WikiPStates.SelectedGbifByArticle, articleId)
        if (Option.isSome(activeGbifOpt)) {
          const obsMap = yield* ctx.readPartition(WikiPStates.GbifObservationsByArticle, articleId)
          let latestObs: GbifTaxonMetadataReceivedEvent | undefined
          for (const obs of obsMap.values()) {
            if (
              obs.taxonSelection.taxonId === activeGbifOpt.value.taxonId &&
              obs.taxonSelection.checklistKey === activeGbifOpt.value.checklistKey &&
              (latestObs === undefined ||
                DateTime.toEpochMillis(obs.fetchedAt) >=
                  DateTime.toEpochMillis(latestObs.fetchedAt))
            ) {
              latestObs = obs
            }
          }
          if (latestObs !== undefined) {
            for (const vn of latestObs.vernacularNames) {
              const lang = vn.language.toLowerCase()
              if (lang === "pt" || lang === "en" || lang === "es") {
                const norm = normalizeName(vn.vernacularName)
                if (norm === "") continue
                const vKey = externalNameValueKey("gbif", articleId, lang, norm)
                const vis = yield* ctx.read(
                  WikiPStates.ClaimVisibilityById,
                  `obs:${vKey}` as TargetKey,
                )
                if (isHiddenVisibility(vis)) continue
                addName(lang, vn.vernacularName, {
                  _tag: "GbifObservation",
                  observationId: latestObs.observationId,
                })
              }
            }
          }
        }

        const result: ArticleNamesMap = {
          pt: [...grouped.pt.values()],
          en: [...grouped.en.values()],
          es: [...grouped.es.values()],
        }
        const hasAny = result.pt.length > 0 || result.en.length > 0 || result.es.length > 0
        if (hasAny) {
          yield* ctx.write(WikiPStates.NamesByArticleId, articleId, result)
        } else {
          yield* ctx.remove(WikiPStates.NamesByArticleId, articleId)
        }
      }
    }),
})

export const NamesSlice = defineSlice({
  name: "names",
  depots: [WikiDepots.ArticleNameClaim, WikiDepots.WikidataRecordReceived],
  pstates: [
    WikiPStates.NamesByArticleId,
    WikiPStates.NameClaimsByArticle,
    WikiPStates.WikidataLabelsByArticle,
    WikiPStates.NameArticlesByAuthor,
    WikiPStates.NameArticlesByTarget,
  ],
  stages: [ConsolidateArticleNamesStage],
})
