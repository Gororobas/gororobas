import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import * as Icons from "../icons"
import { borderWidth, fontSize, lineHeight, radius, space, tones } from "../theme"
import { chipStyle } from "./view"

const triggerStyle = Style.make({ border: 0 })

const iconStyle = Style.make({ opacity: 0.7 })

// NOTE: A native popover opens on tap and keyboard alike and closes on outside clicks and
// Escape, without a model for every chip. `interestfor` opens it on hover too. Where anchor
// positioning is supported it sits under its chip; elsewhere it keeps the browser's centered
// placement.
const popoverStyle = Style.make({
  maxInlineSize: "min(22rem, calc(100vw - 2rem))",
  padding: space[3],
  border: `${borderWidth.hairline} solid ${tones.primary.shade[300]}`,
  borderRadius: radius.md,
  backgroundColor: tones.primary.backgroundCard,
  color: tones.neutral.shade[800],
  fontSize: fontSize.footnote,
  lineHeight: lineHeight.normal,
}).pipe(
  Style.when(When.supports("(anchor-name: --chip)"), {
    inset: "auto",
    marginBlock: space[2],
    positionArea: "block-end span-inline-end",
    positionTryFallbacks: "flip-block, flip-inline",
  }),
)

export type ExplainedChipConfig = Readonly<{
  /** Unique within the page: it names the popover and anchors it to the chip. */
  id: string
  label: string
  explainer: string
}>

/** A value chip whose explainer opens beside it, such as what an "Emergent" stratum means. */
export const view = <Message>(
  { id, label, explainer }: ExplainedChipConfig,
  h: Html.H<Message>,
): View.Content<Message> => {
  const anchor = `--${id}`

  return h.span.children([
    h.button
      .attr("type", "button")
      .attr("popovertarget", String(id))
      .attr("interestfor", String(id))
      .attr("aria-description", String(`O que significa ${label}?`))
      .pipe(
        css(
          chipStyle({ appearance: "tag", isInteractive: true }),
          triggerStyle,
          Style.make({ anchorName: anchor }),
        ),
      )
      .children([label, Icons.infoCircle({ size: "sm", mode: "duotone", styles: [iconStyle] })]),
    h.div
      .id(id)
      .attr("popover", "auto")
      .pipe(css(popoverStyle, Style.make({ positionAnchor: anchor })))
      .children([explainer]),
  ])
}
