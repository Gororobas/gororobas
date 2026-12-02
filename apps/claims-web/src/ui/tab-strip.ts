import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray } from "effect"

import { appText } from "./app-text.js"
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
} from "./theme/index.js"

const tabBarStyle = Style.make({
  display: "flex",
  alignItems: "center",
  gap: space[2],
  flexWrap: "wrap",
})

const tabItemStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  gap: space[2],
  paddingBlock: space[2],
  paddingInline: space[3],
  borderRadius: radius.full,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.border,
  backgroundColor: toneColors.backgroundCard,
  color: toneColors.foregroundMuted,
  fontSize: fontSize.footnote,
  fontWeight: fontWeight.medium,
  lineHeight: lineHeight.tight,
  cursor: "pointer",
  transitionProperty: "background-color, border-color, color",
  transitionDuration: duration.control,
}).pipe(
  Style.when(When.hover, {
    backgroundColor: toneColors.hover,
    color: toneColors.foreground,
  }),
  Style.when(When.focusVisible, focusRingDeclarations),
)

const activeTabItemStyle = Style.make({
  backgroundColor: toneColors.selected.background,
  borderColor: toneColors.selected.border,
  color: toneColors.selected.foreground,
  fontWeight: fontWeight.semibold,
})

export interface TabOption<Id extends string> {
  readonly id: Id
  readonly label: string
  readonly icon?: string
}

export interface TabStripConfig<Id extends string, Msg> {
  readonly options: ReadonlyArray<TabOption<Id>>
  readonly activeId: Id
  readonly onSelect: (id: Id) => Msg
  readonly ariaLabel?: string
}

export const tabStrip = <Id extends string, Msg>(
  h: Html.H<Msg>,
  config: TabStripConfig<Id, Msg>,
): View.Input<Msg> =>
  h.div
    .pipe(css(tabBarStyle, toneStyle("primary")))
    .attr("role", "tablist")
    .attr("aria-label", config.ariaLabel ?? "Lentes de visualização")
    .children(
      ...EffectArray.map(config.options, (option) => {
        const isActive = option.id === config.activeId

        return h.button
          .key(`tab:${option.id}`)
          .attr("type", "button")
          .attr("role", "tab")
          .attr("aria-selected", isActive ? "true" : "false")
          .pipe(css(tabItemStyle, isActive && activeTabItemStyle))
          .on("click", () => config.onSelect(option.id))
          .children(
            option.icon !== undefined ? h.span.children(option.icon) : undefined,
            appText(h, {
              element: "span",
              appearance: "footnote",
              weight: isActive ? "semibold" : "medium",
              children: [option.label],
            }),
          )
      }),
    )
