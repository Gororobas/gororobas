import { Effect, Option } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiPStates } from "../pstates.js"
import { type ArticleId, compareStrings } from "../schemas.js"

/**
 * Pure View (`kind: "view"`): O(affected articles) assembly of `ArticleDocument`!
 * ZERO `readAll` calls during normal microbatches — reads ONLY the delta article IDs from
 * upstream per-article PStates (`NamesByArticleId`, `SelectedWikidataByArticle`,
 * `WikidataConflictsByArticle`, `SelectedGbifByArticle`, `GbifConflictsByArticle`,
 * `GbifTaxonomyByArticleId`, `HeightSummariesByArticleId`).
 * During a zero-replay pure-view rebuild, seeds from upstream article keys cleanly.
 */
export const AssembleArticleDocumentStage = defineStage({
  id: "AssembleArticleDocument",
  kind: "view",
  version: "2",
  description: "O(affected) pure view assembling the final public ArticleDocument.",
  inputDepots: [],
  inputPStates: [
    WikiPStates.NamesByArticleId,
    WikiPStates.SelectedWikidataByArticle,
    WikiPStates.WikidataConflictsByArticle,
    WikiPStates.SelectedGbifByArticle,
    WikiPStates.GbifConflictsByArticle,
    WikiPStates.GbifTaxonomyByArticleId,
    WikiPStates.HeightSummariesByArticleId,
  ],
  outputPStates: [WikiPStates.ArticleDocument],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedArticles = new Set<ArticleId>([
        ...ctx.deltaKeys(WikiPStates.NamesByArticleId),
        ...ctx.deltaKeys(WikiPStates.SelectedWikidataByArticle),
        ...ctx.deltaKeys(WikiPStates.WikidataConflictsByArticle),
        ...ctx.deltaKeys(WikiPStates.SelectedGbifByArticle),
        ...ctx.deltaKeys(WikiPStates.GbifConflictsByArticle),
        ...ctx.deltaKeys(WikiPStates.GbifTaxonomyByArticleId),
        ...ctx.deltaKeys(WikiPStates.HeightSummariesByArticleId),
      ])

      // Pure-view zero-replay seed when invoked with no microbatch deltas
      if (affectedArticles.size === 0) {
        const names = yield* ctx.readAll(WikiPStates.NamesByArticleId)
        const wds = yield* ctx.readAll(WikiPStates.SelectedWikidataByArticle)
        const gbifs = yield* ctx.readAll(WikiPStates.SelectedGbifByArticle)
        const tax = yield* ctx.readAll(WikiPStates.GbifTaxonomyByArticleId)
        const heights = yield* ctx.readAll(WikiPStates.HeightSummariesByArticleId)
        const wdConfs = yield* ctx.readAllPartitions(WikiPStates.WikidataConflictsByArticle)
        const gbifConfs = yield* ctx.readAllPartitions(WikiPStates.GbifConflictsByArticle)
        for (const id of [
          ...names.keys(),
          ...wds.keys(),
          ...gbifs.keys(),
          ...tax.keys(),
          ...heights.keys(),
          ...wdConfs.keys(),
          ...gbifConfs.keys(),
        ]) {
          affectedArticles.add(id)
        }
      }

      for (const articleId of [...affectedArticles].sort(compareStrings)) {
        const names = Option.getOrElse(
          yield* ctx.read(WikiPStates.NamesByArticleId, articleId),
          () => ({ pt: [], en: [], es: [] }),
        )
        const selectedWikidataId = Option.getOrNull(
          yield* ctx.read(WikiPStates.SelectedWikidataByArticle, articleId),
        )
        const selectedGbifOpt = yield* ctx.read(WikiPStates.SelectedGbifByArticle, articleId)
        const selectedGbifTaxonId = Option.isSome(selectedGbifOpt)
          ? selectedGbifOpt.value.taxonId
          : null
        const taxonomy = Option.getOrNull(
          yield* ctx.read(WikiPStates.GbifTaxonomyByArticleId, articleId),
        )
        const height = Option.getOrNull(
          yield* ctx.read(WikiPStates.HeightSummariesByArticleId, articleId),
        )
        const wdConflicts = yield* ctx.readPartition(
          WikiPStates.WikidataConflictsByArticle,
          articleId,
        )
        const gbifConflicts = yield* ctx.readPartition(
          WikiPStates.GbifConflictsByArticle,
          articleId,
        )
        const hasIdConflictWarning = wdConflicts.size > 0 || gbifConflicts.size > 0

        const isEmpty =
          names.pt.length === 0 &&
          names.en.length === 0 &&
          names.es.length === 0 &&
          selectedWikidataId === null &&
          selectedGbifTaxonId === null &&
          taxonomy === null &&
          height === null &&
          !hasIdConflictWarning

        if (isEmpty) {
          yield* ctx.remove(WikiPStates.ArticleDocument, articleId)
        } else {
          yield* ctx.write(WikiPStates.ArticleDocument, articleId, {
            articleId,
            names,
            selectedWikidataId,
            selectedGbifTaxonId,
            hasIdConflictWarning,
            taxonomy,
            height,
          })
        }
      }
    }),
})

export const ArticleDocumentSlice = defineSlice({
  name: "article-document",
  pstates: [WikiPStates.ArticleDocument],
  stages: [AssembleArticleDocumentStage],
})
