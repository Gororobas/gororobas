import { Effect, Option } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiDepots } from "../depots.js"
import { WikiPStates } from "../pstates.js"
import {
  type ArticleId,
  type ClaimVisibilityState,
  type HeightSummary,
  type TargetKey,
  compareStrings,
  safeMaxNumber,
  safeMinNumber,
} from "../schemas.js"

const isHiddenVisibility = (visibility: Option.Option<ClaimVisibilityState>): boolean =>
  Option.isSome(visibility) &&
  (visibility.value._tag === "HIDDEN_BY_OPEN_REPORT" ||
    visibility.value._tag === "HIDDEN_BY_VERDICT")

const warningNoteOf = (visibility: Option.Option<ClaimVisibilityState>): string | null =>
  Option.isSome(visibility) && visibility.value._tag === "WARNED" ? visibility.value.note : null

/**
 * O(affected) plant & cultivar height projection:
 * - Subindexed B-tree claim storage (`HeightClaimsByArticle`), reverse indexes by author & target,
 *   and cultivar parent->child propagation (parents always recomputed before children).
 * - Uses safe min/max reducers (never hits `Math.min(...arr)` argument stack ceiling).
 * - Removed dead `ContextDimensionsById` input dependency (affinity is read-time only!).
 */
export const SummarizeArticleHeightsStage = defineStage({
  id: "SummarizeArticleHeights",
  kind: "fold",
  version: "2",
  description: "O(affected) height summary projection with standing gating, visibility, and cultivar inheritance.",
  inputDepots: [WikiDepots.HeightClaim],
  inputPStates: [WikiPStates.StandingByPersonId, WikiPStates.ClaimVisibilityById],
  outputPStates: [
    WikiPStates.HeightSummariesByArticleId,
    WikiPStates.HeightClaimsByArticle,
    WikiPStates.CultivarParentByArticle,
    WikiPStates.CultivarChildrenByParent,
    WikiPStates.HeightArticlesByAuthor,
    WikiPStates.HeightArticlesByTarget,
  ],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedArticles = new Set<ArticleId>()

      for (const record of ctx.records(WikiDepots.HeightClaim)) {
        const claim = record.payload
        affectedArticles.add(claim.articleId)

        yield* ctx.writeSubkey(
          WikiPStates.HeightClaimsByArticle,
          claim.articleId,
          claim.claimId,
          claim,
        )

        if (claim.cultivarParentArticleId !== undefined) {
          const prevParent = yield* ctx.read(WikiPStates.CultivarParentByArticle, claim.articleId)
          if (Option.isSome(prevParent) && prevParent.value !== claim.cultivarParentArticleId) {
            yield* ctx.removeSubkey(
              WikiPStates.CultivarChildrenByParent,
              prevParent.value,
              claim.articleId,
            )
          }
          if (claim.cultivarParentArticleId !== null) {
            yield* ctx.write(
              WikiPStates.CultivarParentByArticle,
              claim.articleId,
              claim.cultivarParentArticleId,
            )
            yield* ctx.writeSubkey(
              WikiPStates.CultivarChildrenByParent,
              claim.cultivarParentArticleId,
              claim.articleId,
              true,
            )
          } else {
            yield* ctx.remove(WikiPStates.CultivarParentByArticle, claim.articleId)
          }
        }

        if (
          claim.provenance._tag === "CONTRIBUTOR" ||
          claim.provenance._tag === "INFERENCE"
        ) {
          yield* ctx.writeSubkey(
            WikiPStates.HeightArticlesByAuthor,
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
        yield* ctx.writeSubkey(WikiPStates.HeightArticlesByTarget, targetKey, claim.articleId, true)
      }

      for (const personId of ctx.deltaKeys(WikiPStates.StandingByPersonId)) {
        const articles = yield* ctx.readPartition(WikiPStates.HeightArticlesByAuthor, personId)
        for (const articleId of articles.keys()) affectedArticles.add(articleId)
      }

      for (const targetKey of ctx.deltaKeys(WikiPStates.ClaimVisibilityById)) {
        const articles = yield* ctx.readPartition(WikiPStates.HeightArticlesByTarget, targetKey)
        for (const articleId of articles.keys()) affectedArticles.add(articleId)
      }

      if (affectedArticles.size === 0) return

      const cultivarChildrenToUpdate = new Set<ArticleId>()
      for (const articleId of affectedArticles) {
        const children = yield* ctx.readPartition(WikiPStates.CultivarChildrenByParent, articleId)
        for (const childId of children.keys()) cultivarChildrenToUpdate.add(childId)
      }

      const parentsFirst = [...affectedArticles]
        .filter((id) => !cultivarChildrenToUpdate.has(id))
        .sort(compareStrings)
      const childrenAfter = [...cultivarChildrenToUpdate].sort(compareStrings)

      const recomputeArticle = (articleId: ArticleId) =>
        Effect.gen(function* () {
          const claimsMap = yield* ctx.readPartition(WikiPStates.HeightClaimsByArticle, articleId)
          if (claimsMap.size === 0) {
            yield* ctx.remove(WikiPStates.HeightSummariesByArticleId, articleId)
            return
          }

          const contributions: HeightSummary["sources"][number][] = []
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

            contributions.push({
              claimId: claim.claimId,
              source:
                claim.provenance._tag === "EXTERNAL_PROVIDER"
                  ? {
                      _tag: "ExternalObservation",
                      observationId: claim.provenance.observationId,
                      provider: claim.provenance.provider,
                    }
                  : {
                      _tag: "ContributorClaim",
                      claimId: claim.claimId,
                      personId: claim.provenance.personId,
                    },
              minimumCm: claim.minimumCm,
              maximumCm: claim.maximumCm,
              context: claim.context,
              warningNote: warningNoteOf(visibility),
            })
          }

          let parentRange: HeightSummary["parentRange"] = null
          const parentOpt = yield* ctx.read(WikiPStates.CultivarParentByArticle, articleId)
          if (Option.isSome(parentOpt)) {
            const parentSummary = yield* ctx.read(
              WikiPStates.HeightSummariesByArticleId,
              parentOpt.value,
            )
            if (Option.isSome(parentSummary)) {
              parentRange = {
                parentArticleId: parentOpt.value,
                minimumCm: parentSummary.value.minimumCm,
                maximumCm: parentSummary.value.maximumCm,
              }
            }
          }

          if (contributions.length === 0) {
            yield* ctx.remove(WikiPStates.HeightSummariesByArticleId, articleId)
            return
          }

          const mins = contributions
            .map((c) => c.minimumCm)
            .filter((v): v is number => v !== null)
          const maxs = contributions
            .map((c) => c.maximumCm)
            .filter((v): v is number => v !== null)

          yield* ctx.write(WikiPStates.HeightSummariesByArticleId, articleId, {
            minimumCm: safeMinNumber(mins),
            maximumCm: safeMaxNumber(maxs),
            sources: contributions,
            parentRange,
          })
        })

      for (const articleId of parentsFirst) yield* recomputeArticle(articleId)
      for (const childId of childrenAfter) yield* recomputeArticle(childId)
    }),
})

export const HeightsSlice = defineSlice({
  name: "heights",
  depots: [WikiDepots.HeightClaim],
  pstates: [
    WikiPStates.HeightSummariesByArticleId,
    WikiPStates.HeightClaimsByArticle,
    WikiPStates.CultivarParentByArticle,
    WikiPStates.CultivarChildrenByParent,
    WikiPStates.HeightArticlesByAuthor,
    WikiPStates.HeightArticlesByTarget,
  ],
  stages: [SummarizeArticleHeightsStage],
})
