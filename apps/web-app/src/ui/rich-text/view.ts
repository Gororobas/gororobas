import type {
  MediaGalleryItem,
  TiptapBlockNode,
  TiptapDocument,
  TiptapInlineNode,
  TiptapListItemNode,
  TiptapMark,
} from "@gororobas/domain/rich-text/domain"
import { msg } from "@lingui/core/macro"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, Function, Match, Option, Predicate } from "effect"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import type { Translator } from "../../lib/translations"
import { audioUrl, imageUrl } from "../../media-urls"
import { AppText } from "../app-text"
import { fontWeight } from "../theme"
import { borderWidth, fontSize, lineHeight, radius, space, tones } from "../theme"

const documentStyle = Style.make({
  display: "grid",
  rowGap: space[3],
  fontSize: fontSize.regular,
  lineHeight: lineHeight.relaxed,
  color: tones.neutral.shade[900],
})

const headingStyle = Style.make({ color: tones.secondary.emphasis, lineHeight: lineHeight.tight })
const listStyle = Style.make({ display: "grid", rowGap: space[1], paddingInlineStart: space[5] })
const bulletListStyle = Style.make({ listStyle: "disc" })
const orderedListStyle = Style.make({ listStyle: "decimal" })

const quoteStyle = Style.make({
  display: "grid",
  rowGap: space[2],
  paddingInlineStart: space[4],
  borderInlineStart: `${borderWidth.thick} solid ${tones.primary.ramp[400]}`,
  color: tones.neutral.shade[700],
})

const linkStyle = Style.make({ color: tones.secondary.emphasis, textDecoration: "underline" })
const referenceStyle = Style.make({
  color: tones.accent.emphasis,
  fontWeight: fontWeight.semibold,
})
const ruleStyle = Style.make({ borderColor: tones.primary.shade[300] })

const galleryStyle = Style.make({
  display: "flex",
  gap: space[3],
  overflowX: "auto",
  scrollSnapType: "x mandatory",
  scrollbarWidth: "thin",
  paddingBlockEnd: space[1],
})

const galleryItemStyle = Style.make({
  display: "grid",
  rowGap: space[1],
  flex: "0 0 auto",
  inlineSize: "min(18rem, 80%)",
  scrollSnapAlign: "start",
})

const galleryImageStyle = Style.make({
  inlineSize: "100%",
  aspectRatio: "4 / 3",
  objectFit: "cover",
  borderRadius: radius.md,
})

/** Article titles are the page's h1, so content headings start one level below. */
const headingElements = { 1: "h2", 2: "h3", 3: "h4" } as const
const headingAppearances = { 1: "large", 2: "large", 3: "regular" } as const

const markedText = <Message>(
  { text, marks }: Readonly<{ text: string; marks: ReadonlyArray<TiptapMark> }>,
  h: Html.H<Message>,
): View.Content<Message> | string =>
  EffectArray.reduce(
    marks,
    Function.identity<View.Content<Message> | string>(text),
    (inner, mark) =>
      Match.value(mark.type).pipe(
        Match.withReturnType<View.Content<Message> | string>(),
        Match.when("bold", () =>
          AppText.view({ element: "strong", attributes: {}, children: [inner] }, h),
        ),
        Match.when("italic", () =>
          AppText.view({ element: "em", attributes: {}, children: [inner] }, h),
        ),
        Match.when("strike", () => h.s.children([inner])),
        Match.when("code", () => h.code.children([inner])),
        Match.when("link", () => {
          const href = mark.attrs?.["href"]

          return Predicate.isString(href)
            ? h.a
                .attr("href", String(href))
                .attr("target", "_blank")
                .attr("rel", "noopener noreferrer")
                .pipe(css(linkStyle))
                .children([inner])
            : inner
        }),
        Match.exhaustive,
      ),
  )

const inline = <Message>(
  node: TiptapInlineNode,
  h: Html.H<Message>,
): View.Content<Message> | string =>
  Match.value(node).pipe(
    Match.withReturnType<View.Content<Message> | string>(),
    Match.discriminatorsExhaustive("type")({
      text: ({ text, marks }) => markedText({ text, marks: marks ?? [] }, h),
      hardBreak: () => h.br,
      entityReference: ({ attrs }) =>
        h.span.pipe(css(referenceStyle)).children([attrs.labelAtInsertion]),
    }),
  )

const inlineContent = <Message>(
  content: ReadonlyArray<TiptapInlineNode> | undefined,
  h: Html.H<Message>,
) => (content ?? []).map((node) => inline(node, h))

const galleryItem = <Message>(
  { item, i18n }: Readonly<{ item: MediaGalleryItem; i18n: Translator }>,
  h: Html.H<Message>,
): View.Content<Message> => {
  const caption = Option.fromNullishOr(item.caption)

  const media = Match.value(item).pipe(
    Match.withReturnType<View.Content<Message>>(),
    Match.when({ source: "MEDIA_ASSET", format: "IMAGE" }, ({ mediaAssetId, alt }) =>
      h.img
        .attr("src", String(imageUrl(mediaAssetId, 1280)))
        .attr("alt", String(alt ?? item.caption ?? ""))
        .attr("loading", "lazy")
        .pipe(css(galleryImageStyle)),
    ),
    Match.when({ source: "MEDIA_ASSET", format: "AUDIO" }, ({ mediaAssetId }) =>
      h.audio
        .attr("src", String(audioUrl(mediaAssetId)))
        .attr("controls", "")
        .attr("preload", "none"),
    ),
    Match.when({ source: "MEDIA_ASSET" }, () => h.span.children([i18n._(msg`Video`)])),
    Match.when({ source: "EXTERNAL_EMBED", provider: "YOUTUBE" }, ({ providerData }) =>
      h.a
        .attr("href", String(`https://www.youtube.com/watch?v=${providerData.videoId}`))
        .attr("target", "_blank")
        .attr("rel", "noopener noreferrer")
        .pipe(css(linkStyle))
        .children(["Assistir no YouTube"]),
    ),
    Match.when({ source: "EXTERNAL_EMBED", provider: "SPOTIFY" }, ({ providerData }) =>
      h.a
        .attr(
          "href",
          String(
            `https://open.spotify.com/${providerData.resourceType.toLowerCase()}/${providerData.resourceId}`,
          ),
        )
        .attr("target", "_blank")
        .attr("rel", "noopener noreferrer")
        .pipe(css(linkStyle))
        .children(["Ouvir no Spotify"]),
    ),
    Match.exhaustive,
  )

  return h.figure
    .pipe(css(galleryItemStyle))
    .children([
      media,
      ...EffectArray.fromOption(
        Option.map(caption, (text) =>
          h.figcaption.children([
            AppText.view({ element: "span", appearance: "footnote", children: [text] }, h),
          ]),
        ),
      ),
    ])
}

const listItem = <Message>(
  { node, i18n }: Readonly<{ node: TiptapListItemNode; i18n: Translator }>,
  h: Html.H<Message>,
): View.Content<Message> =>
  h.li.children(node.content.map((child) => block({ node: child, i18n }, h)))

const block = <Message>(
  { node, i18n }: Readonly<{ node: TiptapBlockNode; i18n: Translator }>,
  h: Html.H<Message>,
): View.Content<Message> =>
  Match.value(node).pipe(
    Match.withReturnType<View.Content<Message>>(),
    Match.discriminatorsExhaustive("type")({
      paragraph: ({ content }) =>
        AppText.view({ element: "p", attributes: {}, children: inlineContent(content, h) }, h),
      heading: ({ attrs, content }) =>
        AppText.view(
          {
            element: headingElements[attrs.level],
            appearance: headingAppearances[attrs.level],
            weight: "semibold",
            styles: [headingStyle],
            children: inlineContent(content, h),
          },
          h,
        ),
      horizontalRule: () => h.hr.pipe(css(ruleStyle)),
      mediaGallery: ({ attrs }) =>
        h.div
          .attr("role", "group")
          .attr("aria-label", String(i18n._(msg`Gallery`)))
          .pipe(css(galleryStyle))
          .children(attrs.items.map((item) => galleryItem({ item, i18n }, h))),
      blockquote: ({ content }) =>
        AppText.view(
          {
            element: "blockquote",
            attributes: {},
            styles: [quoteStyle],
            children: content.map((child) => block({ node: child, i18n }, h)),
          },
          h,
        ),
      bulletList: ({ content }) =>
        h.ul
          .pipe(css(listStyle, bulletListStyle))
          .children(content.map((item) => listItem({ node: item, i18n }, h))),
      orderedList: ({ content }) =>
        h.ol
          .pipe(css(listStyle, orderedListStyle))
          .children(content.map((item) => listItem({ node: item, i18n }, h))),
    }),
  )

/** Renders stored rich text with the app's typography. */
export const view = <Message>(
  { document, i18n }: Readonly<{ document: TiptapDocument; i18n: Translator }>,
  h: Html.H<Message>,
): View.Content<Message> =>
  h.div.pipe(css(documentStyle)).children(document.content.map((node) => block({ node, i18n }, h)))
