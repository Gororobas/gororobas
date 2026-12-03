import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { appText } from "./app-text.js"
import { focusRingDeclarations } from "./styles/focus-ring.js"
import {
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
  overflowX: "auto",
  scrollbarWidth: "none",
})

const tabItemStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  gap: space[1],
  paddingBlock: space[1],
  paddingInline: space[3],
  borderRadius: radius.full,
  borderWidth: 0,
  backgroundColor: toneColors.backgroundMuted,
  color: toneColors.foreground,
  fontSize: fontSize.footnote,
  fontWeight: fontWeight.medium,
  lineHeight: lineHeight.tight,
  whiteSpace: "nowrap",
  cursor: "pointer",
  transitionProperty: "background-color, color",
  transitionDuration: duration.control,
}).pipe(
  Style.when(When.hover, { backgroundColor: toneColors.hover }),
  Style.when(When.focusVisible, focusRingDeclarations),
)

const activeTabItemStyle = Style.make({
  backgroundColor: toneColors.action.background,
  color: toneColors.action.foreground,
}).pipe(Style.when(When.hover, { backgroundColor: toneColors.action.hover }))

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
              weight: "medium",
              tone: "inherit",
              children: [option.label],
            }),
          )
      }),
    )
