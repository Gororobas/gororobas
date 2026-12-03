import type { SupportedLanguage } from "@gororobas/domain/common/enums"
import { isHiddenProfile } from "@gororobas/domain/profiles/domain"
import type { ApiPublicationCardData } from "@gororobas/domain/publications/domain"
import { tiptapToText } from "@gororobas/domain/rich-text/tiptap-to-text"
import { msg } from "@lingui/core/macro"
import { Color, Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, DateTime, Option } from "effect"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { wikiArticleUrl } from "../../app/route"
import { formatFullDate, formatRelativeDate } from "../../lib/relative-dates"
import { translatorFor } from "../../lib/translations"
import { primaryName } from "../../lib/wiki-article-names"
import { audioUrl, imageUrl } from "../../media-urls"
import { AppText, type AppTextAppearance } from "../app-text"
import { LoadingState } from "../loading-state"
import { MysteriousAuthor } from "../mysterious-author"
import { ProfileRow } from "../profile-row"
import { focusRingDeclarations } from "../styles/focus-ring"
import {
  borderWidth,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  toneColors,
  tones,
  toneStyle,
} from "../theme"

// Ported from live-draft-solid's publication card.

const rowStyle = Style.make({ display: "flex", alignItems: "center", gap: space[3] })

const tagsRowStyle = Style.make({
  display: "flex",
  minInlineSize: 0,
  flex: 1,
  gap: space[2],
  overflowX: "auto",
  overscrollBehaviorInline: "contain",
  paddingBlockEnd: space[1],
  scrollbarWidth: "none",
})

const tagStyle = Style.make({
  flexShrink: 0,
  border: `${borderWidth.hairline} dashed ${toneColors.borderStrong}`,
  borderRadius: radius.full,
  cornerShape: "squircle",
  backgroundColor: toneColors.background,
  paddingBlock: space[1],
  paddingInline: space[3],
  color: toneColors.foregroundMuted,
  fontSize: fontSize.footnote,
  fontWeight: fontWeight.medium,
  lineHeight: lineHeight.tight,
  outline: "none",
}).pipe(Style.when(When.focusVisible, focusRingDeclarations))

const cardCopyStyle = Style.make({
  marginBlockStart: space[3],
  display: "-webkit-box",
  overflow: "hidden",
  WebkitBoxOrient: "vertical",
  WebkitLineClamp: "3",
  whiteSpace: "pre-line",
  color: toneColors.foreground,
})

const mediaStyle = Style.make({
  display: "grid",
  rowGap: space[2],
  marginBlockStart: space[4],
})

const imageStyle = Style.make({
  inlineSize: "100%",
  maxBlockSize: "20rem",
  objectFit: "cover",
  borderRadius: radius.lg,
})

const footerStyle = Style.make({
  display: "flex",
  alignItems: "center",
  gap: space[2],
  marginBlockStart: space[4],
  borderBlockStart: `${borderWidth.hairline} dashed ${toneColors.border}`,
  paddingBlockStart: space[3],
})

// Publication cards read like recipe cards pinned to the page: a lighter lip along the top,
// a warm wash under it and squircle corners.
const cardStyle = Style.make({
  position: "relative",
  display: "block",
  borderWidth: borderWidth.thick,
  borderStyle: "solid",
  borderColor: tones.secondary.background,
  borderBlockStartColor: tones.secondary.ramp[400],
  borderRadius: space[7],
  cornerShape: "squircle",
  backgroundColor: tones.secondary.backgroundCard,
  backgroundImage: `linear-gradient(to bottom, ${Color.alpha(tones.secondary.background, 0.55)}, transparent ${space[10]})`,
  paddingInline: space[5],
  paddingBlockStart: space[5],
  paddingBlockEnd: space[4],
  color: tones.secondary.foreground,
}).pipe(Style.merge(toneStyle("secondary")))

/** Short posts read larger, like a note; longer ones settle into body text. */
const SHORT_POST_LENGTH = 180
const copyAppearance = (content: string): AppTextAppearance =>
  content.trim().length <= SHORT_POST_LENGTH ? "large" : "regular"

export type PublicationCardConfig = Readonly<{
  language: SupportedLanguage
  publication: ApiPublicationCardData
  /** Dates read relative to it; without it, cards show the full date. */
  maybeToday: Option.Option<DateTime.Utc>
}>

/** A post or event as it appears in lists: when, its themes, an excerpt, its first media, and who wrote it. */
export const view = <Message>(
  { language, publication, maybeToday }: PublicationCardConfig,
  h: Html.H<Message>,
): View.Content<Message> => {
  const content = tiptapToText(publication.content)
  const maybeAudio = EffectArray.findFirst(
    publication.mediaAssets,
    (media) => media.format === "AUDIO",
  )
  const maybeImage = EffectArray.findFirst(
    publication.mediaAssets,
    (media) => media.format === "IMAGE",
  )
  const maybePublishedAt = Option.fromNullishOr(publication.publishedAt)

  return h.article.pipe(css(cardStyle)).children([
    h.div.pipe(css(rowStyle)).children([
      AppText.view(
        {
          element: "p",
          appearance: "footnote",
          tone: "neutral",
          isMuted: true,
          weight: "medium",
          styles: [Style.make({ flexShrink: 0 })],
          attributes: {
            title: Option.map(maybePublishedAt, (date) => formatFullDate(date, language)).pipe(
              Option.getOrUndefined,
            ),
          },
          children: [
            Option.match(maybePublishedAt, {
              onNone: () => translatorFor(language)._(msg`Draft`),
              onSome: (date) =>
                Option.match(maybeToday, {
                  onNone: () => formatFullDate(date, language),
                  onSome: (today) => formatRelativeDate({ date, today, language }),
                }),
            }),
          ],
        },
        h,
      ),
      h.div
        .attr("aria-label", String(translatorFor(language)._(msg`Themes`)))
        .pipe(css(tagsRowStyle))
        .children(
          publication.concepts.map((concept) =>
            h.a
              .key(concept.id)
              .attr("href", String(wikiArticleUrl(language, concept)))
              .pipe(css(tagStyle))
              .children([primaryName(concept)]),
          ),
        ),
    ]),
    AppText.view(
      {
        element: "p",
        appearance: copyAppearance(content),
        lineHeight: "normal",
        styles: [cardCopyStyle],
        children: [content],
      },
      h,
    ),
    ...EffectArray.match(
      [...EffectArray.fromOption(maybeAudio), ...EffectArray.fromOption(maybeImage)],
      {
        onEmpty: () => [],
        onNonEmpty: (media) => [
          h.div.pipe(css(mediaStyle)).children(
            media.map((item) =>
              item.format === "AUDIO"
                ? h.audio
                    .attr("src", String(audioUrl(item.id)))
                    .attr("controls", "")
                    .attr("preload", "none")
                : h.img
                    .attr("src", String(imageUrl(item.id, 1280)))
                    .attr("alt", "")
                    .attr("loading", "lazy")
                    .pipe(css(imageStyle)),
            ),
          ),
        ],
      },
    ),
    h.footer
      .pipe(css(footerStyle))
      .children([
        isHiddenProfile(publication.owner)
          ? MysteriousAuthor.view({ id: `mysterious-author-${publication.id}`, language }, h)
          : ProfileRow.view({ profile: publication.owner, language, size: "compact" }, h),
      ]),
  ])
}

const skeletonTagsStyle = Style.make({ display: "flex", gap: space[2] })

const skeletonCopyStyle = Style.make({
  display: "grid",
  rowGap: space[2],
  marginBlockStart: space[4],
})

const skeletonOwnerTextStyle = Style.make({ display: "grid", flex: 1, rowGap: space[2] })

/** A publication card on its way, on the same recipe-card surface. */
export const skeleton = <Message>(h: Html.H<Message>): View.Content<Message> =>
  h.div
    .pipe(css(cardStyle))
    .children([
      h.div
        .pipe(css(rowStyle))
        .children([
          LoadingState.bone({ shape: "pill" }, h),
          h.div
            .pipe(css(skeletonTagsStyle))
            .children([
              LoadingState.bone({ shape: "pill" }, h),
              LoadingState.bone({ shape: "pill" }, h),
            ]),
        ]),
      h.div
        .pipe(css(skeletonCopyStyle))
        .children([
          LoadingState.bone({ shape: "line" }, h),
          LoadingState.bone({ shape: "line" }, h),
          LoadingState.bone({ shape: "shortLine" }, h),
        ]),
      h.div
        .pipe(css(footerStyle))
        .children([
          LoadingState.bone({ shape: "avatar" }, h),
          h.div
            .pipe(css(skeletonOwnerTextStyle))
            .children([
              LoadingState.bone({ shape: "shortLine" }, h),
              LoadingState.bone(
                { shape: "shortLine", styles: [Style.make({ inlineSize: "35%" })] },
                h,
              ),
            ]),
        ]),
    ])

const skeletonListStyle = Style.make({ display: "grid", rowGap: space[3] })

/** `count` publication cards on their way, stacked as lists of them are. */
export const skeletons = <Message>(count: number, h: Html.H<Message>): View.Content<Message> =>
  h.div.pipe(css(skeletonListStyle)).children(EffectArray.makeBy(count, () => skeleton(h)))
