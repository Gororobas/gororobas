import {
  initializeLoroRichText,
  loroRichTextToTiptap,
  tiptapToText,
  updateLoroRichText,
} from "@gororobas/domain"
import { Array as EffectArray, DateTime, Option, Order, Result, Schema } from "effect"
import { LoroDoc } from "loro-crdt"

import { ClaimAdded, ClaimData } from "../claims.js"
import { ClaimId, ProfileId } from "../ids.js"
import {
  LoroDocUpdate,
  NonEmptyTrimmedString,
  SupportedLanguage,
  TiptapDocument,
  UtcTimestamp,
} from "../primitives.js"

export const ArticleTextProjection = Schema.Struct({
  language: SupportedLanguage,
  document: TiptapDocument,
  plainText: NonEmptyTrimmedString,
  claimCount: Schema.Int,
  contributorIds: Schema.Array(ProfileId),
  latestClaimedAt: UtcTimestamp,
  claimIds: Schema.Array(ClaimId),
})

export type ArticleTextProjection = typeof ArticleTextProjection.Type

type ArticleTextClaimEntry = {
  readonly claim: ClaimAdded
  readonly update: LoroDocUpdate
}

const compareTextClaims: Order.Order<ArticleTextClaimEntry> = Order.combine(
  Order.mapInput(Order.Number, (entry: ArticleTextClaimEntry) =>
    DateTime.toEpochMillis(entry.claim.claimedAt),
  ),
  Order.mapInput(Order.String, (entry: ArticleTextClaimEntry) => entry.claim.claimId),
)

const collectArticleTextClaims = (
  claims: ReadonlyArray<ClaimAdded>,
  language: SupportedLanguage,
): ReadonlyArray<ArticleTextClaimEntry> => {
  const matching = EffectArray.filterMap(claims, (claim) =>
    ClaimData.guards.ARTICLE_TEXT(claim.data) && claim.data.language === language
      ? Result.succeed({
          claim,
          update: claim.data.loroUpdate,
        })
      : Result.failVoid,
  )

  return EffectArray.sort(matching, compareTextClaims)
}

/**
 * Reconstruct a language's rich-text document by chronologically replaying its `ARTICLE_TEXT` Loro updates.
 */
export const projectArticleText = (
  claims: ReadonlyArray<ClaimAdded>,
  language: SupportedLanguage,
): Option.Option<ArticleTextProjection> =>
  EffectArray.match(collectArticleTextClaims(claims, language), {
    onEmpty: () => Option.none(),
    onNonEmpty: (orderedClaims) => {
      const doc = new LoroDoc()
      doc.configDefaultTextStyle({ expand: "after" })

      EffectArray.forEach(orderedClaims, (entry) => {
        doc.import(entry.update)
      })

      const rootContent = doc.getMap("content")

      if (EffectArray.isReadonlyArrayEmpty(rootContent.keys())) {
        return Option.none()
      }

      const tiptapDocument = loroRichTextToTiptap(rootContent)
      const rawPlainText = tiptapToText(tiptapDocument).trim()
      const plainTextOption = Schema.decodeOption(NonEmptyTrimmedString)(rawPlainText)

      return Option.match(plainTextOption, {
        onNone: () => Option.none(),
        onSome: (plainText) => {
          const contributorIds = EffectArray.dedupe(
            EffectArray.filterMap(orderedClaims, (entry) =>
              Result.fromOption(entry.claim.authorProfileId, () => undefined),
            ),
          )

          const latestClaim = EffectArray.lastNonEmpty(orderedClaims)

          const claimIds = EffectArray.map(orderedClaims, (entry) => entry.claim.claimId)

          return Option.some(
            ArticleTextProjection.make({
              language,
              document: tiptapDocument,
              plainText,
              claimCount: orderedClaims.length,
              contributorIds,
              latestClaimedAt: latestClaim.claim.claimedAt,
              claimIds,
            }),
          )
        },
      })
    },
  })

/**
 * Compute an incremental `LoroDocUpdate` from existing updates and the desired next Tiptap document.
 */
export const computeIncrementalArticleTextUpdate = (
  existingUpdates: ReadonlyArray<LoroDocUpdate>,
  nextDocument: TiptapDocument,
): Option.Option<LoroDocUpdate> => {
  const doc = new LoroDoc()
  doc.configDefaultTextStyle({ expand: "after" })

  EffectArray.forEach(existingUpdates, (update) => {
    doc.import(update)
  })

  const from = doc.version()
  const rootContent = doc.getMap("content")

  if (
    EffectArray.isReadonlyArrayEmpty(existingUpdates) ||
    EffectArray.isReadonlyArrayEmpty(rootContent.keys())
  ) {
    initializeLoroRichText(rootContent, nextDocument)
  } else {
    updateLoroRichText(rootContent, nextDocument)
  }

  doc.commit()
  const bytes = doc.export({ mode: "update", from })

  if (bytes.byteLength === 0) {
    return Option.none()
  }

  return Schema.decodeOption(LoroDocUpdate)(bytes)
}
