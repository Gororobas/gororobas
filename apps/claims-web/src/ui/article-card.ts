import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { Option } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { appText } from "./app-text.js"
import { borderWidth, duration, fontWeight, radius, space, tones } from "./theme/index.js"

// A color block holding a square photo, and a cream panel curving into it with the names.
const mediaSize = "7rem"

// The panel overlaps the media by this much, so its curve sits over the photo.
const panelOverlap = space[8]

const cardStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr)",
  minBlockSize: mediaSize,
  overflow: "hidden",
  borderWidth: borderWidth.thick,
  borderStyle: "solid",
  borderColor: tones.accent.background,
  borderBlockStartColor: tones.accent.shade[400],
  borderRadius: space[7],
  backgroundColor: tones.primary.ramp[300],
  color: "inherit",
  textDecoration: "none",
  transition: `transform ${duration.fast}`,
}).pipe(Style.when(When.hover, { transform: "translateY(-0.125rem)" }))

const mediaStyle = Style.make({
  position: "relative",
  boxSizing: "content-box",
  inlineSize: mediaSize,
  aspectRatio: "1",
  paddingInlineEnd: panelOverlap,
  backgroundImage: `linear-gradient(to bottom right, ${tones.primary.ramp[700]}, ${tones.primary.ramp[300]})`,
})

const imageStyle = Style.make({
  position: "absolute",
  inset: 0,
  inlineSize: "100%",
  blockSize: "100%",
  objectFit: "cover",
})

const panelStyle = Style.make({
  position: "relative",
  display: "grid",
  alignContent: "center",
  justifyItems: "start",
  rowGap: space[1],
  marginInlineStart: `calc(-1 * ${panelOverlap})`,
  paddingBlock: space[3],
  paddingInline: space[4],
  borderStartStartRadius: "2.5rem",
  borderEndStartRadius: "1.25rem",
  backgroundColor: tones.primary.backgroundCard,
})

const kindStyle = Style.make({
  paddingBlock: `calc(${space[1]} / 2)`,
  paddingInline: space[2],
  borderRadius: radius.full,
  backgroundColor: tones.accent.ramp[100],
  color: tones.accent.ramp[800],
  fontWeight: fontWeight.semibold,
})

export interface ArticleCardConfig {
  readonly href: string
  readonly kindLabel: string
  readonly name: string
  readonly scientificName: Option.Option<string>
  readonly photoUrl: Option.Option<string>
}

/** One article in the index grid; without a photo the color block stands in. */
export const articleCard = <Msg>(h: Html.H<Msg>, config: ArticleCardConfig): View.Input<Msg> =>
  h.a
    .attr("href", config.href)
    .pipe(css(cardStyle))
    .children(
      h.div
        .pipe(css(mediaStyle))
        .children(
          Option.isSome(config.photoUrl)
            ? h.img
                .attr("src", config.photoUrl.value)
                .attr("alt", config.name)
                .attr("loading", "lazy")
                .pipe(css(imageStyle))
            : undefined,
        ),
      h.div.pipe(css(panelStyle)).children(
        h.span
          .pipe(css(kindStyle))
          .children(
            appText(h, { element: "span", appearance: "caption", children: [config.kindLabel] }),
          ),
        appText(h, {
          element: "h3",
          appearance: "xl",
          weight: "bold",
          styles: [Style.make({ color: tones.secondary.emphasis })],
          children: [config.name],
        }),
        Option.isSome(config.scientificName)
          ? appText(h, {
              element: "p",
              appearance: "footnote",
              italic: true,
              styles: [Style.make({ color: tones.neutral.shade[700] })],
              children: [config.scientificName.value],
            })
          : undefined,
      ),
    )
