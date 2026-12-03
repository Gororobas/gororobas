import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, Option } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { appText } from "./app-text.js"
import { radius, scrim, space, toneColors, tones } from "./theme/index.js"

export interface CarouselPhoto {
  readonly url: string
  readonly caption: Option.Option<string>
  readonly credit: Option.Option<string>
}

const carouselStyle = Style.make({
  display: "flex",
  gap: space[3],
  overflowX: "auto",
  scrollSnapType: "inline mandatory",
  scrollbarWidth: "none",
  // Lets the next card peek in, hinting that the row scrolls.
  paddingInlineEnd: space[8],
})

const photoCardStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: space[2],
  flex: "0 0 min(18.75rem, 80%)",
  scrollSnapAlign: "start",
  padding: space[4],
  borderRadius: radius.lg,
  backgroundColor: toneColors.backgroundCard,
})

const imageFrameStyle = Style.make({
  position: "relative",
  inlineSize: "100%",
  aspectRatio: "269 / 220",
  overflow: "hidden",
  borderRadius: radius.md,
  backgroundColor: toneColors.backgroundMuted,
})

const imageStyle = Style.make({
  inlineSize: "100%",
  blockSize: "100%",
  objectFit: "cover",
})

const creditStyle = Style.make({
  position: "absolute",
  insetInlineStart: space[2],
  insetBlockEnd: space[2],
  paddingBlock: space[1],
  paddingInline: space[2],
  borderRadius: radius.full,
  backgroundColor: scrim,
  color: tones.neutral.background,
})

const captionStyle = Style.make({ textAlign: "center" })

/** Featured photos: a swipeable row of framed photos, each with its credit badge and caption. */
export const photoCarousel = <Msg>(
  h: Html.H<Msg>,
  config: { readonly photos: ReadonlyArray<CarouselPhoto> },
): View.Input<Msg> =>
  h.div.pipe(css(carouselStyle)).children(
    ...EffectArray.map(config.photos, (photo, index) =>
      h.figure
        .key(`carousel-photo:${index}:${photo.url}`)
        .pipe(css(photoCardStyle), css(Style.make({ margin: 0 })))
        .children(
          h.div.pipe(css(imageFrameStyle)).children(
            h.img
              .attr("src", photo.url)
              .attr(
                "alt",
                Option.getOrElse(photo.caption, () => "Foto da planta"),
              )
              .attr("loading", index === 0 ? "eager" : "lazy")
              .pipe(css(imageStyle)),
            Option.isSome(photo.credit)
              ? h.span.pipe(css(creditStyle)).children(
                  appText(h, {
                    element: "span",
                    appearance: "caption",
                    weight: "medium",
                    children: [photo.credit.value],
                  }),
                )
              : undefined,
          ),
          Option.isSome(photo.caption)
            ? h.figcaption.pipe(css(captionStyle)).children(
                appText(h, {
                  element: "span",
                  appearance: "regular",
                  children: [photo.caption.value],
                }),
              )
            : undefined,
        ),
    ),
  )
