import { Recipe, Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { focusRingDeclarations } from "../styles/focus-ring"
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  toneColors,
  tones,
} from "../theme"

export const chipStyle = Recipe.make({
  name: "Chip",
  base: {
    display: "inline-flex",
    alignItems: "center",
    gap: space[1],
    flexShrink: 0,
    paddingBlock: space[1],
    paddingInline: space[3],
    borderRadius: radius.full,
    cornerShape: "squircle",
    fontSize: fontSize.footnote,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    whiteSpace: "nowrap",
    textDecoration: "none",
    transitionProperty: "background-color, color",
    transitionDuration: duration.control,
  },
  variants: {
    appearance: {
      /** A value, such as an article's usage. */
      tag: { backgroundColor: tones.primary.ramp[400], color: tones.neutral.ramp[800] },
      /** A choice that narrows a list, in the tone of the surface it's on. */
      option: { backgroundColor: toneColors.backgroundMuted, color: toneColors.foreground },
      selectedOption: {
        backgroundColor: toneColors.action.background,
        color: toneColors.action.foreground,
      },
    },
    isInteractive: {
      true: Style.make({ cursor: "pointer", outline: "none" }).pipe(
        Style.when(When.hover, { filter: "brightness(0.96)" }),
        Style.when(When.focusVisible, focusRingDeclarations),
      ),
    },
  },
  defaults: { appearance: "tag", isInteractive: false },
})

export type ChipConfig<Message> = Readonly<{
  label: string
  appearance?: "tag" | "option" | "selectedOption"
  /** Renders a link, such as a filter that changes the URL. */
  href?: string
  onClick?: Message
  /** Makes a clickable chip a toggle, announced as pressed or not, such as a filter option. */
  isPressed?: boolean
  attributes?: Readonly<Record<string, string | undefined>>
}>

export const view = <Message>(
  config: ChipConfig<Message>,
  h: Html.H<Message>,
): View.Content<Message> => {
  const appearance = config.appearance ?? "tag"
  const isInteractive = config.href !== undefined || config.onClick !== undefined

  const styling = css(chipStyle({ appearance, isInteractive }))
  const attributes = config.attributes ?? {}

  if (config.href !== undefined) {
    return h.a
      .attrs(attributes)
      .pipe(styling)
      .attr("href", config.href)
      .attr("aria-current", appearance === "selectedOption" ? "true" : undefined)
      .children(config.label)
  }

  if (config.onClick !== undefined) {
    return h.button
      .attrs(attributes)
      .pipe(styling)
      .attr("type", "button")
      .attr(
        "aria-pressed",
        config.isPressed === undefined ? undefined : config.isPressed ? "true" : "false",
      )
      .on("click", config.onClick)
      .children(config.label)
  }

  return h.span.attrs(attributes).pipe(styling).children(config.label)
}
