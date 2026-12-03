import { Recipe, Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { Option } from "effect"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import * as Icons from "../icons"
import { tones } from "../theme"

const thumbnailStyle = Recipe.make({
  name: "Thumbnail",
  base: Style.make({
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    aspectRatio: "1",
    // A rounded square where corner-shape is unsupported, a full squircle where it is.
    borderRadius: "28%",
    cornerShape: "squircle",
    objectFit: "cover",
    backgroundColor: tones.primary.ramp[300],
    color: tones.accent.emphasis,
    overflow: "hidden",
  }).pipe(Style.when(When.supports("(corner-shape: squircle)"), { borderRadius: "50%" })),
  variants: {
    size: {
      xs: { inlineSize: "2.25rem" },
      sm: { inlineSize: "3rem" },
      md: { inlineSize: "5rem" },
      lg: { inlineSize: "7.5rem" },
    },
  },
  defaults: { size: "md" },
})

/** A square image, or a sprout when the content has none. */
export const view = <Message>(
  config: Readonly<{
    /** At least 300px wide, such as `imageUrl(id, 300)`. */
    maybeSrc: Option.Option<string>
    alt: string
    size?: "xs" | "sm" | "md" | "lg"
  }>,
  h: Html.H<Message>,
): View.Content<Message> =>
  Option.match(config.maybeSrc, {
    onNone: () =>
      h.div
        .attr("aria-hidden", "true")
        .pipe(css(thumbnailStyle({ size: config.size ?? "md" })))
        .children([Icons.sprout({ size: "lg" })]),
    onSome: (src) =>
      h.img
        .attr("src", String(src))
        .attr("alt", String(config.alt))
        .attr("loading", "lazy")
        .pipe(css(thumbnailStyle({ size: config.size ?? "md" }))),
  })
