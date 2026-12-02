import { DateTime, Effect, Option } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiDepots } from "../depots.js"
import { WikiPStates } from "../pstates.js"
import {
  type ArticleId,
  type GbifTaxonMetadataReceivedEvent,
  compareStrings,
} from "../schemas.js"

export const IndexGbifObservationStage = defineStage({
  id: "IndexGbifObservation",
  kind: "fold",
  version: "2",
  description: "Stores GBIF taxon metadata observations keyed by observationId and subindexed by articleId.",
  inputDepots: [WikiDepots.GbifTaxonMetadataReceived],
  inputPStates: [],
  outputPStates: [WikiPStates.GbifObservationsById, WikiPStates.GbifObservationsByArticle],
  run: (ctx) =>
    Effect.gen(function* () {
      for (const record of ctx.records(WikiDepots.GbifTaxonMetadataReceived)) {
        yield* ctx.write(
          WikiPStates.GbifObservationsById,
          record.payload.observationId,
          record.payload,
        )
        yield* ctx.writeSubkey(
          WikiPStates.GbifObservationsByArticle,
          record.payload.taxonSelection.articleId,
          record.payload.observationId,
          record.payload,
        )
      }
    }),
})

/**
 * Pure View (`kind: "view"`): projects GbifTaxonomyByArticleId in O(affected articles)
 * using `SelectedGbifByArticle` + `GbifObservationsByArticle`.
 */
export const ProjectGbifTaxonomyStage = defineStage({
  id: "ProjectGbifTaxonomy",
  kind: "view",
  version: "2",
  description: "Pure view projecting latest matching GBIF taxonomy per article.",
  inputDepots: [],
  inputPStates: [WikiPStates.SelectedGbifByArticle, WikiPStates.GbifObservationsByArticle],
  outputPStates: [WikiPStates.GbifTaxonomyByArticleId],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedArticles = new Set<ArticleId>([
        ...ctx.deltaKeys(WikiPStates.SelectedGbifByArticle),
        ...ctx.deltaKeys(WikiPStates.GbifObservationsByArticle),
      ])

      // Pure-view zero-replay seed
      if (affectedArticles.size === 0) {
        const allSelected = yield* ctx.readAll(WikiPStates.SelectedGbifByArticle)
        for (const articleId of allSelected.keys()) affectedArticles.add(articleId)
      }

      for (const articleId of [...affectedArticles].sort(compareStrings)) {
        const activeOpt = yield* ctx.read(WikiPStates.SelectedGbifByArticle, articleId)
        if (Option.isNone(activeOpt)) {
          yield* ctx.remove(WikiPStates.GbifTaxonomyByArticleId, articleId)
          continue
        }
        const active = activeOpt.value
        const observations = yield* ctx.readPartition(
          WikiPStates.GbifObservationsByArticle,
          articleId,
        )

        let latest: GbifTaxonMetadataReceivedEvent | undefined
        for (const obs of observations.values()) {
          if (
            obs.taxonSelection.taxonId !== active.taxonId ||
            obs.taxonSelection.checklistKey !== active.checklistKey
          ) {
            continue
          }
          if (
            latest === undefined ||
            DateTime.toEpochMillis(obs.fetchedAt) >= DateTime.toEpochMillis(latest.fetchedAt)
          ) {
            latest = obs
          }
        }

        if (latest === undefined) {
          yield* ctx.remove(WikiPStates.GbifTaxonomyByArticleId, articleId)
        } else {
          yield* ctx.write(WikiPStates.GbifTaxonomyByArticleId, articleId, {
            observationId: latest.observationId,
            scientificName: latest.scientificName,
            taxonRank: latest.taxonRank,
            classification: [...latest.classification],
          })
        }
      }
    }),
})

export const GbifTaxonomySlice = defineSlice({
  name: "gbif-taxonomy",
  depots: [WikiDepots.GbifTaxonMetadataReceived],
  pstates: [
    WikiPStates.GbifObservationsById,
    WikiPStates.GbifObservationsByArticle,
    WikiPStates.GbifTaxonomyByArticleId,
  ],
  stages: [IndexGbifObservationStage, ProjectGbifTaxonomyStage],
})
