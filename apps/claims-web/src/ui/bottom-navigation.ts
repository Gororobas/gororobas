import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { appText } from "./app-text.js"
import { borderWidth, layer, space, toneColors, tones } from "./theme/index.js"

const barStyle = Style.make({
  position: "fixed",
  insetInline: space[0],
  insetBlockEnd: space[0],
  zIndex: layer.header,
  display: "flex",
  justifyContent: "space-around",
  paddingBlockStart: space[2],
  paddingInline: space[2],
  backgroundColor: toneColors.backgroundCard,
  borderBlockStartWidth: borderWidth.hairline,
  borderBlockStartStyle: "solid",
  borderBlockStartColor: toneColors.border,
})

const itemStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  paddingBlock: space[2],
  paddingInline: space[3],
  textDecoration: "none",
  color: tones.neutral.shade[700],
})

const currentItemStyle = Style.make({ color: tones.accent.ramp[950] })

export interface BottomNavigationItem {
  readonly label: string
  readonly href: string
  readonly isCurrent: boolean
}

export const bottomNavigation = <Msg>(
  h: Html.H<Msg>,
  config: { readonly items: ReadonlyArray<BottomNavigationItem> },
): View.Input<Msg> =>
  h.nav
    .attr("aria-label", "Navegação principal")
    .pipe(css(barStyle))
    .children(
      ...EffectArray.map(config.items, (item) =>
        h.a
          .key(`bottom-nav:${item.href}`)
          .attr("href", item.href)
          .attr("aria-current", item.isCurrent ? "page" : undefined)
          .pipe(css(itemStyle, item.isCurrent && currentItemStyle))
          .children(
            appText(h, {
              element: "span",
              appearance: "caption",
              weight: "medium",
              tone: "inherit",
              children: [item.label],
            }),
          ),
      ),
    )
