import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Recipe, Style, When } from "@pleat/core"
import { css } from "@pleat/ui"

import { focusRingDeclarations } from "./styles/focus-ring.js"
import { borderWidth, radius, space, toneColors, toneStyle, type Tone } from "./theme/index.js"

export const appCardStyle = Recipe.make({
  name: "ClaimsAppCard",
  base: {
    borderWidth: borderWidth.hairline,
    borderStyle: "solid",
    borderColor: toneColors.border,
    borderRadius: radius.lg,
    backgroundColor: toneColors.backgroundCard,
    color: toneColors.foreground,
  },
  variants: {
    kind: {
      compact: { padding: space[3] },
      card: { padding: space[4] },
      panel: { padding: space[6] },
    },
    isInteractive: {
      true: Style.make({ outline: "none", cursor: "pointer" }).pipe(
        Style.when(When.hover, {
          backgroundColor: toneColors.hover,
          borderColor: toneColors.borderStrong,
        }),
        Style.when(When.focusVisible, focusRingDeclarations),
      ),
    },
    isSelected: {
      true: {
        backgroundColor: toneColors.selected.background,
        borderColor: toneColors.selected.border,
        color: toneColors.selected.foreground,
      },
    },
  },
  defaults: { kind: "card", isInteractive: false, isSelected: false },
})

export interface AppCardConfig<Msg, R = never> {
  readonly children: ReadonlyArray<View.Input<Msg, R>>
  readonly kind?: "compact" | "card" | "panel"
  readonly tone?: Tone
  readonly isInteractive?: boolean
  readonly isSelected?: boolean
  readonly styles?: ReadonlyArray<Style.Style>
}

export const appCard = <Msg, R = never>(
  h: Html.H<Msg>,
  config: AppCardConfig<Msg, R>,
): View.Input<Msg, R> => {
  const extraStyle = Style.mergeAll(config.styles ?? [])

  return h.div
    .pipe(
      css(
        config.tone !== undefined ? toneStyle(config.tone) : undefined,
        appCardStyle({
          kind: config.kind ?? "card",
          isInteractive: config.isInteractive ?? false,
          isSelected: config.isSelected ?? false,
        }),
        extraStyle,
      ),
    )
    .children(...config.children)
}
