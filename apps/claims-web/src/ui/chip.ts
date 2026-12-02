import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Recipe, Style, When } from "@pleat/core"
import { css } from "@pleat/ui"

import { focusRingDeclarations } from "./styles/focus-ring.js"
import {
  borderWidth,
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  toneColors,
  toneStyle,
  tones,
  type Tone,
} from "./theme/index.js"

export const chipStyle = Recipe.make({
  name: "ClaimsChip",
  base: {
    display: "inline-flex",
    alignItems: "center",
    gap: space[1],
    flexShrink: 0,
    paddingBlock: space[1],
    paddingInline: space[3],
    borderRadius: radius.full,
    borderWidth: borderWidth.hairline,
    borderStyle: "solid",
    borderColor: "transparent",
    fontSize: fontSize.footnote,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    whiteSpace: "nowrap",
    textDecoration: "none",
    transitionProperty: "background-color, border-color, color",
    transitionDuration: duration.control,
  },
  variants: {
    appearance: {
      tag: {
        backgroundColor: tones.primary.ramp[200],
        borderColor: tones.primary.ramp[300],
        color: tones.neutral.ramp[900],
      },
      subtle: {
        backgroundColor: toneColors.backgroundMuted,
        borderColor: toneColors.border,
        color: toneColors.foreground,
      },
      accent: {
        backgroundColor: tones.accent.ramp[100],
        borderColor: tones.accent.ramp[300],
        color: tones.accent.ramp[900],
      },
      selectedOption: {
        backgroundColor: toneColors.action.background,
        borderColor: toneColors.action.background,
        color: toneColors.action.foreground,
      },
    },
    isInteractive: {
      true: Style.make({ cursor: "pointer", outline: "none" }).pipe(
        Style.when(When.hover, { filter: "brightness(0.95)" }),
        Style.when(When.focusVisible, focusRingDeclarations),
      ),
    },
  },
  defaults: { appearance: "tag", isInteractive: false },
})

export interface ChipConfig<Msg> {
  readonly label: string
  readonly appearance?: "tag" | "subtle" | "accent" | "selectedOption"
  readonly tone?: Tone
  readonly onClick?: () => Msg
  readonly isPressed?: boolean
  readonly styles?: ReadonlyArray<Style.Style>
}

export const chipView = <Msg>(h: Html.H<Msg>, config: ChipConfig<Msg>): View.Input<Msg> => {
  const appearance = config.appearance ?? "tag"
  const isInteractive = config.onClick !== undefined
  const extraStyle = Style.mergeAll(config.styles ?? [])

  const chipCss = css(
    config.tone !== undefined ? toneStyle(config.tone) : undefined,
    chipStyle({ appearance, isInteractive }),
    extraStyle,
  )

  if (config.onClick !== undefined) {
    const baseBtn = h.button.attr("type", "button").pipe(chipCss).on("click", config.onClick)

    const withPressed =
      config.isPressed !== undefined
        ? baseBtn.attr("aria-pressed", config.isPressed ? "true" : "false")
        : baseBtn

    return withPressed.children(config.label)
  }

  return h.span.pipe(chipCss).children(config.label)
}
