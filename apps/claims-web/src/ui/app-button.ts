import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Recipe, Style, When } from "@pleat/core"
import { css } from "@pleat/ui"

import { focusRingDeclarations } from "./styles/focus-ring.js"
import {
  borderWidth,
  controlSize,
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  toneColors,
  toneStyle,
  type Tone,
} from "./theme/index.js"

const enabled = (condition: When.Condition) => When.all(condition, When.not(When.disabled))

export const appButtonStyle = Recipe.make({
  name: "ClaimsAppButton",
  base: Style.make({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space[2],
    minInlineSize: 0,
    borderWidth: borderWidth.hairline,
    borderStyle: "solid",
    borderRadius: radius.full,
    fontSize: fontSize.footnote,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    textAlign: "center",
    textDecoration: "none",
    cursor: "pointer",
    transitionProperty: "background-color, border-color, color, opacity, transform",
    transitionDuration: duration.control,
  }).pipe(
    Style.when(enabled(When.active), { transform: "translateY(1px)" }),
    Style.when(When.focusVisible, focusRingDeclarations),
    Style.when(When.disabled, { opacity: 0.5, cursor: "not-allowed" }),
  ),
  variants: {
    mode: {
      solid: Style.make({
        backgroundColor: toneColors.action.background,
        borderColor: toneColors.action.background,
        color: toneColors.action.foreground,
      }).pipe(
        Style.when(enabled(When.hover), { backgroundColor: toneColors.action.hover }),
        Style.when(enabled(When.active), { backgroundColor: toneColors.action.pressed }),
      ),
      outline: Style.make({
        backgroundColor: "transparent",
        borderColor: toneColors.controlBorder,
        color: toneColors.foreground,
      }).pipe(
        Style.when(enabled(When.hover), {
          backgroundColor: toneColors.backgroundCard,
          borderColor: toneColors.foreground,
        }),
      ),
      tonal: Style.make({
        backgroundColor: toneColors.backgroundMuted,
        borderColor: toneColors.border,
        color: toneColors.foreground,
      }).pipe(
        Style.when(enabled(When.hover), {
          backgroundColor: toneColors.hover,
          borderColor: toneColors.borderStrong,
        }),
      ),
      ghost: Style.make({
        backgroundColor: "transparent",
        borderColor: "transparent",
        color: toneColors.foreground,
      }).pipe(Style.when(enabled(When.hover), { backgroundColor: toneColors.hover })),
    },
    size: {
      sm: { minBlockSize: controlSize.sm, paddingInline: space[3], paddingBlock: space[1] },
      md: { minBlockSize: controlSize.md, paddingInline: space[4], paddingBlock: space[2] },
      lg: { minBlockSize: controlSize.lg, paddingInline: space[5], paddingBlock: space[3] },
    },
  },
  defaults: { mode: "solid", size: "md" },
})

export interface AppButtonConfig<Msg, R = never> {
  readonly children: ReadonlyArray<View.Input<Msg, R>>
  readonly mode?: "solid" | "outline" | "tonal" | "ghost"
  readonly size?: "sm" | "md" | "lg"
  readonly tone?: Tone
  readonly type?: "button" | "submit"
  readonly disabled?: boolean
  readonly onClick?: () => Msg
  readonly ariaLabel?: string
  readonly styles?: ReadonlyArray<Style.Style>
}

export const appButton = <Msg, R = never>(
  h: Html.H<Msg>,
  config: AppButtonConfig<Msg, R>,
): View.Input<Msg, R> => {
  const extraStyle = Style.mergeAll(config.styles ?? [])

  const styled = h.button
    .attr("type", config.type ?? "button")
    .pipe(
      css(
        config.tone !== undefined ? toneStyle(config.tone) : undefined,
        appButtonStyle({ mode: config.mode ?? "solid", size: config.size ?? "md" }),
        extraStyle,
      ),
    )

  const withAria =
    config.ariaLabel !== undefined ? styled.attr("aria-label", config.ariaLabel) : styled

  const withDisabled = config.disabled === true ? withAria.attr("disabled", "true") : withAria

  const withClick =
    config.onClick !== undefined ? withDisabled.on("click", config.onClick) : withDisabled

  return withClick.children(...config.children)
}
