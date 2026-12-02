import { DateTime, Effect, Option } from "effect"

import { defineSlice, defineStage } from "../../rama/index.js"
import { WikiDepots } from "../depots.js"
import {
  type GbifClaimState,
  WikiPStates,
  type WikidataClaimState,
} from "../pstates.js"
import {
  type ArticleId,
  type ClaimId,
  DEFAULT_GBIF_CHECKLIST_KEY,
  type GbifChecklistKey,
  type GbifTaxonId,
  type SelectedGbifArticle,
  type SelectedWikidataArticle,
  type TargetKey,
  type WikidataId,
  compareStrings,
  safeMinNumber,
  utcMs,
} from "../schemas.js"
import { WikiWorkflowTasks } from "../workflows.js"

const isHiddenVis = (vis: Option.Option<{ readonly _tag: string }>): boolean =>
  Option.isSome(vis) &&
  (vis.value._tag === "HIDDEN_BY_OPEN_REPORT" || vis.value._tag === "HIDDEN_BY_VERDICT")

const compareWikidataClaims = (left: WikidataClaimState, right: WikidataClaimState): number => {
  const leftRank = left.evaluationStatus === "APPROVED" ? 0 : 1
  const rightRank = right.evaluationStatus === "APPROVED" ? 0 : 1
  if (leftRank !== rightRank) return leftRank - rightRank
  const leftOrd = left.evaluatedOffset ?? left.claimedOffset
  const rightOrd = right.evaluatedOffset ?? right.claimedOffset
  if (leftOrd !== rightOrd) return leftOrd - rightOrd
  return compareStrings(left.claimId, right.claimId)
}

/**
 * O(affected) Wikidata ID exclusive ownership & conflict handover stage:
 * - Processes `WikidataIdClaim` and `ClaimEvaluated` in strict global causal offset order.
 * - Uses subindexed reverse indexes (`WikidataClaimsByAuthor`, `ByArticle`, `ByWikidataId`)
 *   so reporting an unrelated height claim or blocking a user NEVER scans unrelated articles!
 * - Enqueues `FetchWikidataEntity` Effect Workflow with `batchToOffset` in its idempotency key
 *   so re-selections cleanly trigger a fresh fetch!
 */
export const SelectWikidataIdStage = defineStage({
  id: "SelectWikidataId",
  kind: "fold",
  version: "2",
  description: "O(affected) exclusive Wikidata ID ownership, conflict tracking, and workflow dispatch.",
  inputDepots: [WikiDepots.WikidataIdClaim, WikiDepots.ClaimEvaluated],
  inputPStates: [WikiPStates.StandingByPersonId, WikiPStates.ClaimVisibilityById],
  outputPStates: [
    WikiPStates.ArticlesByWikidataId,
    WikiPStates.WikidataIdConflicts,
    WikiPStates.SelectedWikidataByArticle,
    WikiPStates.WikidataConflictsByArticle,
    WikiPStates.WikidataClaimById,
    WikiPStates.WikidataClaimsByArticle,
    WikiPStates.WikidataClaimsByWikidataId,
    WikiPStates.WikidataClaimsByAuthor,
  ],
  workflows: [WikiWorkflowTasks.FetchWikidataEntity],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedArticles = new Set<ArticleId>()
      const affectedWikidataIds = new Set<WikidataId>()
      let batchTimestamp = utcMs(0)

      const ordered = ctx.recordsInOrder([
        WikiDepots.WikidataIdClaim,
        WikiDepots.ClaimEvaluated,
      ])

      for (const item of ordered) {
        batchTimestamp = item.record.appendedAt
        if (item.depot === "WikidataIdClaim") {
          const p = item.record.payload
          yield* ctx.write(WikiPStates.WikidataClaimById, p.claimId, {
            claimId: p.claimId,
            articleId: p.articleId,
            wikidataId: p.wikidataId,
            authorId: p.provenance.personId,
            claimedAt: p.claimedAt,
            claimedOffset: item.record.offset,
            evaluationStatus: "PENDING",
            evaluationId: null,
            evaluatedOffset: null,
          })
          yield* ctx.writeSubkey(WikiPStates.WikidataClaimsByArticle, p.articleId, p.claimId, true)
          yield* ctx.writeSubkey(
            WikiPStates.WikidataClaimsByWikidataId,
            p.wikidataId,
            p.claimId,
            true,
          )
          yield* ctx.writeSubkey(
            WikiPStates.WikidataClaimsByAuthor,
            p.provenance.personId,
            p.claimId,
            true,
          )
          affectedArticles.add(p.articleId)
          affectedWikidataIds.add(p.wikidataId)
        } else {
          const p = item.record.payload
          const existing = yield* ctx.read(WikiPStates.WikidataClaimById, p.claimId)
          if (Option.isSome(existing)) {
            yield* ctx.write(WikiPStates.WikidataClaimById, p.claimId, {
              ...existing.value,
              evaluationStatus: p.status,
              evaluationId: p.evaluationId,
              evaluatedOffset: item.record.offset,
            })
            affectedArticles.add(existing.value.articleId)
            affectedWikidataIds.add(existing.value.wikidataId)
          }
        }
      }

      // Standing deltas -> O(author's Wikidata claims)
      for (const personId of ctx.deltaKeys(WikiPStates.StandingByPersonId)) {
        const claimIds = yield* ctx.readPartition(WikiPStates.WikidataClaimsByAuthor, personId)
        for (const claimId of claimIds.keys()) {
          const claim = yield* ctx.read(WikiPStates.WikidataClaimById, claimId)
          if (Option.isSome(claim)) {
            affectedArticles.add(claim.value.articleId)
            affectedWikidataIds.add(claim.value.wikidataId)
          }
        }
      }

      // Visibility deltas -> ONLY claims that actually exist in WikidataClaimById!
      for (const targetKey of ctx.deltaKeys(WikiPStates.ClaimVisibilityById)) {
        if (!targetKey.startsWith("claim:")) continue
        const claimId = targetKey.slice("claim:".length) as ClaimId
        const claim = yield* ctx.read(WikiPStates.WikidataClaimById, claimId)
        if (Option.isSome(claim)) {
          affectedArticles.add(claim.value.articleId)
          affectedWikidataIds.add(claim.value.wikidataId)
        }
      }

      if (affectedArticles.size === 0 && affectedWikidataIds.size === 0) return

      // Include any previously selected wikidataIds of affected articles AND any articles competing on affected wikidataIds
      for (const articleId of [...affectedArticles]) {
        const prevWd = yield* ctx.read(WikiPStates.SelectedWikidataByArticle, articleId)
        if (Option.isSome(prevWd)) affectedWikidataIds.add(prevWd.value)
        const prevConfs = yield* ctx.readPartition(WikiPStates.WikidataConflictsByArticle, articleId)
        for (const wdId of prevConfs.keys()) affectedWikidataIds.add(wdId)
      }
      for (const wdId of [...affectedWikidataIds]) {
        const claimIds = yield* ctx.readPartition(WikiPStates.WikidataClaimsByWikidataId, wdId)
        for (const claimId of claimIds.keys()) {
          const claim = yield* ctx.read(WikiPStates.WikidataClaimById, claimId)
          if (Option.isSome(claim)) affectedArticles.add(claim.value.articleId)
        }
        const prevSel = yield* ctx.read(WikiPStates.ArticlesByWikidataId, wdId)
        if (Option.isSome(prevSel)) affectedArticles.add(prevSel.value.articleId)
      }

      const isEligible = (claim: WikidataClaimState) =>
        Effect.gen(function* () {
          if (claim.evaluationStatus === "REJECTED") return false
          const standing = yield* ctx.read(WikiPStates.StandingByPersonId, claim.authorId)
          if (Option.isNone(standing) || standing.value._tag !== "VOUCHED") return false
          const vis = yield* ctx.read(
            WikiPStates.ClaimVisibilityById,
            `claim:${claim.claimId}` as TargetKey,
          )
          return !isHiddenVis(vis)
        })

      // Step A: For each affected article, find its best eligible claim.
      const bestByArticle = new Map<ArticleId, WikidataClaimState>()
      for (const articleId of [...affectedArticles].sort(compareStrings)) {
        const claimIds = yield* ctx.readPartition(WikiPStates.WikidataClaimsByArticle, articleId)
        const eligibleForArticle: WikidataClaimState[] = []
        for (const claimId of claimIds.keys()) {
          const claimOpt = yield* ctx.read(WikiPStates.WikidataClaimById, claimId)
          if (Option.isSome(claimOpt) && (yield* isEligible(claimOpt.value))) {
            eligibleForArticle.push(claimOpt.value)
          }
        }
        eligibleForArticle.sort(compareWikidataClaims)
        const best = eligibleForArticle[0]
        if (best !== undefined) {
          bestByArticle.set(articleId, best)
          affectedWikidataIds.add(best.wikidataId)
        }
      }

      // Step B: Resolve exclusive winner + conflicts per affected wikidataId!
      const nextSelectedByArticle = new Map<ArticleId, WikidataId>()
      const nextConflictsByArticle = new Map<ArticleId, Set<WikidataId>>()

      for (const wdId of [...affectedWikidataIds].sort(compareStrings)) {
        const candidates: WikidataClaimState[] = []
        for (const best of bestByArticle.values()) {
          if (best.wikidataId === wdId) candidates.push(best)
        }
        candidates.sort(compareWikidataClaims)

        const prevSel = yield* ctx.read(WikiPStates.ArticlesByWikidataId, wdId)
        const winner = candidates[0]

        if (winner === undefined) {
          yield* ctx.remove(WikiPStates.ArticlesByWikidataId, wdId)
          yield* ctx.remove(WikiPStates.WikidataIdConflicts, wdId)
          continue
        }

        const selected: SelectedWikidataArticle = {
          articleId: winner.articleId,
          provenance: {
            kind: "CLAIM",
            claimId: winner.claimId,
            evaluationId: winner.evaluationId,
            status: winner.evaluationStatus === "APPROVED" ? "APPROVED" : "PENDING",
          },
        }
        nextSelectedByArticle.set(winner.articleId, wdId)

        yield* ctx.write(WikiPStates.ArticlesByWikidataId, wdId, selected)

        const selectionChanged =
          Option.isNone(prevSel) || prevSel.value.articleId !== selected.articleId
        if (selectionChanged) {
          const requestedAt =
            DateTime.toEpochMillis(batchTimestamp) > 0 ? batchTimestamp : winner.claimedAt
          // Include `ctx.batchToOffset` so re-selections after temporary hiding cleanly refetch!
          const idempotencyKey = `wikidata:${selected.articleId}:${wdId}:${selected.provenance.claimId}@${ctx.batchToOffset}`
          yield* ctx.enqueueWorkflow(WikiWorkflowTasks.FetchWikidataEntity, {
            idempotencyKey,
            payload: {
              idempotencyKey,
              articleId: selected.articleId,
              wikidataId: wdId,
              provenance: selected.provenance,
              requestedAt,
              checklistKey: DEFAULT_GBIF_CHECKLIST_KEY,
            },
          })
        }

        if (candidates.length > 1) {
          const competing = candidates.slice(1)
          const minSinceMs =
            safeMinNumber(competing.map((c) => DateTime.toEpochMillis(c.claimedAt))) ?? 0
          yield* ctx.write(WikiPStates.WikidataIdConflicts, wdId, {
            selected: { articleId: winner.articleId, claimId: winner.claimId },
            conflicting: competing.map((c) => ({ articleId: c.articleId, claimId: c.claimId })),
            since: utcMs(minSinceMs),
          })
          for (const c of candidates) {
            let set = nextConflictsByArticle.get(c.articleId)
            if (set === undefined) {
              set = new Set()
              nextConflictsByArticle.set(c.articleId, set)
            }
            set.add(wdId)
          }
        } else {
          yield* ctx.remove(WikiPStates.WikidataIdConflicts, wdId)
        }
      }

      // Update per-article reverse projections (so AssembleArticleDocument stays O(affected)!)
      for (const articleId of [...affectedArticles].sort(compareStrings)) {
        const nextWd = nextSelectedByArticle.get(articleId)
        if (nextWd !== undefined) {
          yield* ctx.write(WikiPStates.SelectedWikidataByArticle, articleId, nextWd)
        } else {
          yield* ctx.remove(WikiPStates.SelectedWikidataByArticle, articleId)
        }

        const prevConfs = yield* ctx.readPartition(WikiPStates.WikidataConflictsByArticle, articleId)
        const nextConfs = nextConflictsByArticle.get(articleId) ?? new Set<WikidataId>()
        for (const oldWd of prevConfs.keys()) {
          if (!nextConfs.has(oldWd)) {
            yield* ctx.removeSubkey(WikiPStates.WikidataConflictsByArticle, articleId, oldWd)
          }
        }
        for (const newWd of nextConfs) {
          yield* ctx.writeSubkey(WikiPStates.WikidataConflictsByArticle, articleId, newWd, true)
        }
      }
    }),
})

/**
 * O(affected) GBIF Taxon ID selection (Approved > Unambiguous Wikidata > Pending + Conflict Handover).
 */
export const SelectGbifTaxonIdStage = defineStage({
  id: "SelectGbifTaxonId",
  kind: "fold",
  version: "2",
  description: "O(affected) exclusive GBIF taxon ID ownership, conflict tracking, and workflow dispatch.",
  inputDepots: [
    WikiDepots.GbifTaxonIdClaim,
    WikiDepots.ClaimEvaluated,
    WikiDepots.WikidataRecordReceived,
  ],
  inputPStates: [
    WikiPStates.StandingByPersonId,
    WikiPStates.ClaimVisibilityById,
    WikiPStates.ArticlesByWikidataId,
  ],
  outputPStates: [
    WikiPStates.ArticlesByGbifTaxonId,
    WikiPStates.GbifTaxonIdConflicts,
    WikiPStates.SelectedGbifByArticle,
    WikiPStates.GbifConflictsByArticle,
    WikiPStates.GbifClaimById,
    WikiPStates.GbifClaimsByArticle,
    WikiPStates.GbifClaimsByTaxonId,
    WikiPStates.GbifClaimsByAuthor,
    WikiPStates.WikidataGbifLinkByArticle,
    WikiPStates.WikidataGbifArticlesByTaxon,
    WikiPStates.WikidataGbifArticlesByWikidata,
  ],
  workflows: [WikiWorkflowTasks.FetchGbifTaxonData],
  run: (ctx) =>
    Effect.gen(function* () {
      const affectedArticles = new Set<ArticleId>()
      const affectedTaxonIds = new Set<GbifTaxonId>()
      let batchTimestamp = utcMs(0)

      const ordered = ctx.recordsInOrder([
        WikiDepots.GbifTaxonIdClaim,
        WikiDepots.ClaimEvaluated,
        WikiDepots.WikidataRecordReceived,
      ])

      for (const item of ordered) {
        batchTimestamp = item.record.appendedAt
        if (item.depot === "GbifTaxonIdClaim") {
          const p = item.record.payload
          yield* ctx.write(WikiPStates.GbifClaimById, p.claimId, {
            claimId: p.claimId,
            articleId: p.articleId,
            taxonId: p.taxonId,
            checklistKey: p.checklistKey,
            authorId: p.provenance.personId,
            claimedAt: p.claimedAt,
            claimedOffset: item.record.offset,
            evaluationStatus: "PENDING",
            evaluationId: null,
            evaluatedOffset: null,
          })
          yield* ctx.writeSubkey(WikiPStates.GbifClaimsByArticle, p.articleId, p.claimId, true)
          yield* ctx.writeSubkey(WikiPStates.GbifClaimsByTaxonId, p.taxonId, p.claimId, true)
          yield* ctx.writeSubkey(
            WikiPStates.GbifClaimsByAuthor,
            p.provenance.personId,
            p.claimId,
            true,
          )
          affectedArticles.add(p.articleId)
          affectedTaxonIds.add(p.taxonId)
        } else if (item.depot === "ClaimEvaluated") {
          const p = item.record.payload
          const existing = yield* ctx.read(WikiPStates.GbifClaimById, p.claimId)
          if (Option.isSome(existing)) {
            yield* ctx.write(WikiPStates.GbifClaimById, p.claimId, {
              ...existing.value,
              evaluationStatus: p.status,
              evaluationId: p.evaluationId,
              evaluatedOffset: item.record.offset,
            })
            affectedArticles.add(existing.value.articleId)
            affectedTaxonIds.add(existing.value.taxonId)
          }
        } else {
          const p = item.record.payload
          const articleId = p.wikidataSelection.articleId
          const prevLink = yield* ctx.read(WikiPStates.WikidataGbifLinkByArticle, articleId)
          if (Option.isSome(prevLink)) {
            affectedTaxonIds.add(prevLink.value.taxonId)
            yield* ctx.removeSubkey(
              WikiPStates.WikidataGbifArticlesByTaxon,
              prevLink.value.taxonId,
              articleId,
            )
            yield* ctx.removeSubkey(
              WikiPStates.WikidataGbifArticlesByWikidata,
              prevLink.value.wikidataId,
              articleId,
            )
          }
          affectedArticles.add(articleId)

          if (p.gbifTaxonIds.length === 1) {
            const taxonId = p.gbifTaxonIds[0]!
            yield* ctx.write(WikiPStates.WikidataGbifLinkByArticle, articleId, {
              articleId,
              wikidataId: p.wikidataSelection.wikidataId,
              observationId: p.observationId,
              taxonId,
              checklistKey: p.checklistKey,
              receivedAt: p.fetchedAt,
              receivedOffset: item.record.offset,
            })
            yield* ctx.writeSubkey(WikiPStates.WikidataGbifArticlesByTaxon, taxonId, articleId, true)
            yield* ctx.writeSubkey(
              WikiPStates.WikidataGbifArticlesByWikidata,
              p.wikidataSelection.wikidataId,
              articleId,
              true,
            )
            affectedTaxonIds.add(taxonId)
          } else {
            yield* ctx.remove(WikiPStates.WikidataGbifLinkByArticle, articleId)
          }
        }
      }

      // Standing deltas -> O(author's GBIF claims)
      for (const personId of ctx.deltaKeys(WikiPStates.StandingByPersonId)) {
        const claimIds = yield* ctx.readPartition(WikiPStates.GbifClaimsByAuthor, personId)
        for (const claimId of claimIds.keys()) {
          const claim = yield* ctx.read(WikiPStates.GbifClaimById, claimId)
          if (Option.isSome(claim)) {
            affectedArticles.add(claim.value.articleId)
            affectedTaxonIds.add(claim.value.taxonId)
          }
        }
      }

      // Visibility deltas -> ONLY claims actually in GbifClaimById
      for (const targetKey of ctx.deltaKeys(WikiPStates.ClaimVisibilityById)) {
        if (!targetKey.startsWith("claim:")) continue
        const claimId = targetKey.slice("claim:".length) as ClaimId
        const claim = yield* ctx.read(WikiPStates.GbifClaimById, claimId)
        if (Option.isSome(claim)) {
          affectedArticles.add(claim.value.articleId)
          affectedTaxonIds.add(claim.value.taxonId)
        }
      }

      // Wikidata selection deltas -> ONLY articles with WikidataGbifLinks for that wikidataId
      for (const wdId of ctx.deltaKeys(WikiPStates.ArticlesByWikidataId)) {
        const linkedArticles = yield* ctx.readPartition(
          WikiPStates.WikidataGbifArticlesByWikidata,
          wdId,
        )
        for (const articleId of linkedArticles.keys()) {
          affectedArticles.add(articleId)
          const link = yield* ctx.read(WikiPStates.WikidataGbifLinkByArticle, articleId)
          if (Option.isSome(link)) affectedTaxonIds.add(link.value.taxonId)
        }
      }

      if (affectedArticles.size === 0 && affectedTaxonIds.size === 0) return

      // Expand to competing articles on affected taxonIds and previous selections of affected articles
      for (const articleId of [...affectedArticles]) {
        const prevSel = yield* ctx.read(WikiPStates.SelectedGbifByArticle, articleId)
        if (Option.isSome(prevSel)) affectedTaxonIds.add(prevSel.value.taxonId)
        const prevConfs = yield* ctx.readPartition(WikiPStates.GbifConflictsByArticle, articleId)
        for (const tid of prevConfs.keys()) affectedTaxonIds.add(tid)
      }
      for (const taxonId of [...affectedTaxonIds]) {
        const claimIds = yield* ctx.readPartition(WikiPStates.GbifClaimsByTaxonId, taxonId)
        for (const claimId of claimIds.keys()) {
          const claim = yield* ctx.read(WikiPStates.GbifClaimById, claimId)
          if (Option.isSome(claim)) affectedArticles.add(claim.value.articleId)
        }
        const wdLinked = yield* ctx.readPartition(WikiPStates.WikidataGbifArticlesByTaxon, taxonId)
        for (const artId of wdLinked.keys()) affectedArticles.add(artId)
        const prevSel = yield* ctx.read(WikiPStates.ArticlesByGbifTaxonId, taxonId)
        if (Option.isSome(prevSel)) affectedArticles.add(prevSel.value.articleId)
      }

      type Candidate = {
        readonly articleId: ArticleId
        readonly taxonId: GbifTaxonId
        readonly checklistKey: GbifChecklistKey
        readonly rank: number // 0 = APPROVED claim, 1 = WIKIDATA, 2 = PENDING claim
        readonly order: number
        readonly sinceMs: number
        readonly provenance: SelectedGbifArticle["provenance"]
        readonly triggerKey: string
      }

      const cmp = (left: Candidate, right: Candidate): number => {
        if (left.rank !== right.rank) return left.rank - right.rank
        if (left.order !== right.order) return left.order - right.order
        return compareStrings(left.articleId, right.articleId)
      }

      const isEligibleClaim = (claim: GbifClaimState) =>
        Effect.gen(function* () {
          if (claim.evaluationStatus === "REJECTED") return false
          const standing = yield* ctx.read(WikiPStates.StandingByPersonId, claim.authorId)
          if (Option.isNone(standing) || standing.value._tag !== "VOUCHED") return false
          const vis = yield* ctx.read(
            WikiPStates.ClaimVisibilityById,
            `claim:${claim.claimId}` as TargetKey,
          )
          return !isHiddenVis(vis)
        })

      // Step A: Best eligible candidate per affected article
      const bestByArticle = new Map<ArticleId, Candidate>()
      for (const articleId of [...affectedArticles].sort(compareStrings)) {
        const candidates: Candidate[] = []

        const claimIds = yield* ctx.readPartition(WikiPStates.GbifClaimsByArticle, articleId)
        for (const claimId of claimIds.keys()) {
          const claimOpt = yield* ctx.read(WikiPStates.GbifClaimById, claimId)
          if (Option.isNone(claimOpt) || !(yield* isEligibleClaim(claimOpt.value))) continue
          const claim = claimOpt.value
          const isApproved = claim.evaluationStatus === "APPROVED"
          candidates.push({
            articleId: claim.articleId,
            taxonId: claim.taxonId,
            checklistKey: claim.checklistKey,
            rank: isApproved ? 0 : 2,
            order: claim.evaluatedOffset ?? claim.claimedOffset,
            sinceMs: DateTime.toEpochMillis(claim.claimedAt),
            provenance: {
              kind: "CLAIM",
              claimId: claim.claimId,
              evaluationId: claim.evaluationId,
              status: isApproved ? "APPROVED" : "PENDING",
            },
            triggerKey: claim.claimId,
          })
        }

        const linkOpt = yield* ctx.read(WikiPStates.WikidataGbifLinkByArticle, articleId)
        if (Option.isSome(linkOpt)) {
          const link = linkOpt.value
          const currentWd = yield* ctx.read(WikiPStates.ArticlesByWikidataId, link.wikidataId)
          if (Option.isSome(currentWd) && currentWd.value.articleId === articleId) {
            candidates.push({
              articleId,
              taxonId: link.taxonId,
              checklistKey: link.checklistKey,
              rank: 1,
              order: link.receivedOffset,
              sinceMs: DateTime.toEpochMillis(link.receivedAt),
              provenance: {
                kind: "WIKIDATA",
                wikidataId: link.wikidataId,
                observationId: link.observationId,
              },
              triggerKey: link.observationId,
            })
          }
        }

        candidates.sort(cmp)
        const best = candidates[0]
        if (best !== undefined) {
          bestByArticle.set(articleId, best)
          affectedTaxonIds.add(best.taxonId)
        }
      }

      // Step B: Exclusive ownership & conflict handover per affected taxonId
      const nextSelectedByArticle = new Map<
        ArticleId,
        { readonly taxonId: GbifTaxonId; readonly checklistKey: GbifChecklistKey }
      >()
      const nextConflictsByArticle = new Map<ArticleId, Set<GbifTaxonId>>()

      for (const taxonId of [...affectedTaxonIds].sort(compareStrings)) {
        const list: Candidate[] = []
        for (const best of bestByArticle.values()) {
          if (best.taxonId === taxonId) list.push(best)
        }
        list.sort(cmp)

        const prevSel = yield* ctx.read(WikiPStates.ArticlesByGbifTaxonId, taxonId)
        const winner = list[0]

        if (winner === undefined) {
          yield* ctx.remove(WikiPStates.ArticlesByGbifTaxonId, taxonId)
          yield* ctx.remove(WikiPStates.GbifTaxonIdConflicts, taxonId)
          continue
        }

        const selected: SelectedGbifArticle = {
          articleId: winner.articleId,
          provenance: winner.provenance,
          checklistKey: winner.checklistKey,
        }
        nextSelectedByArticle.set(winner.articleId, {
          taxonId,
          checklistKey: winner.checklistKey,
        })

        // Equality-checked write in engine means unchanged entries produce ZERO deltaKeys!
        yield* ctx.write(WikiPStates.ArticlesByGbifTaxonId, taxonId, selected)

        const selectionChanged =
          Option.isNone(prevSel) ||
          prevSel.value.articleId !== selected.articleId ||
          prevSel.value.checklistKey !== selected.checklistKey

        if (selectionChanged) {
          const requestedAt =
            DateTime.toEpochMillis(batchTimestamp) > 0 ? batchTimestamp : utcMs(winner.sinceMs)
          const idempotencyKey = `gbif:${selected.articleId}:${taxonId}:${selected.checklistKey}:${winner.triggerKey}@${ctx.batchToOffset}`
          yield* ctx.enqueueWorkflow(WikiWorkflowTasks.FetchGbifTaxonData, {
            idempotencyKey,
            payload: {
              idempotencyKey,
              articleId: selected.articleId,
              taxonId,
              checklistKey: selected.checklistKey,
              provenance: selected.provenance,
              requestedAt,
            },
          })
        }

        if (list.length > 1) {
          const competing = list.slice(1)
          const minSinceMs = safeMinNumber(competing.map((c) => c.sinceMs)) ?? 0
          yield* ctx.write(WikiPStates.GbifTaxonIdConflicts, taxonId, {
            selected: { articleId: winner.articleId, provenance: winner.provenance },
            conflicting: competing.map((c) => ({
              articleId: c.articleId,
              provenance: c.provenance,
            })),
            since: utcMs(minSinceMs),
          })
          for (const c of list) {
            let set = nextConflictsByArticle.get(c.articleId)
            if (set === undefined) {
              set = new Set()
              nextConflictsByArticle.set(c.articleId, set)
            }
            set.add(taxonId)
          }
        } else {
          yield* ctx.remove(WikiPStates.GbifTaxonIdConflicts, taxonId)
        }
      }

      // Maintain per-article reverse projections for O(affected) downstream stages
      for (const articleId of [...affectedArticles].sort(compareStrings)) {
        const nextGbif = nextSelectedByArticle.get(articleId)
        if (nextGbif !== undefined) {
          yield* ctx.write(WikiPStates.SelectedGbifByArticle, articleId, nextGbif)
        } else {
          yield* ctx.remove(WikiPStates.SelectedGbifByArticle, articleId)
        }

        const prevConfs = yield* ctx.readPartition(WikiPStates.GbifConflictsByArticle, articleId)
        const nextConfs = nextConflictsByArticle.get(articleId) ?? new Set<GbifTaxonId>()
        for (const oldTid of prevConfs.keys()) {
          if (!nextConfs.has(oldTid)) {
            yield* ctx.removeSubkey(WikiPStates.GbifConflictsByArticle, articleId, oldTid)
          }
        }
        for (const newTid of nextConfs) {
          yield* ctx.writeSubkey(WikiPStates.GbifConflictsByArticle, articleId, newTid, true)
        }
      }
    }),
})

export const ExternalIdsSlice = defineSlice({
  name: "external-ids",
  depots: [
    WikiDepots.WikidataIdClaim,
    WikiDepots.GbifTaxonIdClaim,
    WikiDepots.ClaimEvaluated,
    WikiDepots.WikidataRecordReceived,
  ],
  pstates: [
    WikiPStates.ArticlesByWikidataId,
    WikiPStates.WikidataIdConflicts,
    WikiPStates.SelectedWikidataByArticle,
    WikiPStates.WikidataConflictsByArticle,
    WikiPStates.WikidataClaimById,
    WikiPStates.WikidataClaimsByArticle,
    WikiPStates.WikidataClaimsByWikidataId,
    WikiPStates.WikidataClaimsByAuthor,
    WikiPStates.ArticlesByGbifTaxonId,
    WikiPStates.GbifTaxonIdConflicts,
    WikiPStates.SelectedGbifByArticle,
    WikiPStates.GbifConflictsByArticle,
    WikiPStates.GbifClaimById,
    WikiPStates.GbifClaimsByArticle,
    WikiPStates.GbifClaimsByTaxonId,
    WikiPStates.GbifClaimsByAuthor,
    WikiPStates.WikidataGbifLinkByArticle,
    WikiPStates.WikidataGbifArticlesByTaxon,
    WikiPStates.WikidataGbifArticlesByWikidata,
  ],
  stages: [SelectWikidataIdStage, SelectGbifTaxonIdStage],
  workflowTasks: [WikiWorkflowTasks.FetchWikidataEntity, WikiWorkflowTasks.FetchGbifTaxonData],
})
