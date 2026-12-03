import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { appText } from "./app-text.js"
import { focusRingDeclarations } from "./styles/focus-ring.js"
import { borderWidth, duration, radius, space, toneColors, tones } from "./theme/index.js"

const rowButtonStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[2],
  inlineSize: "100%",
  textAlign: "start",
  paddingBlock: space[3],
  paddingInline: 0,
  borderWidth: 0,
  borderBlockEndWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.border,
  backgroundColor: "transparent",
  cursor: "pointer",
  transitionProperty: "background-color, border-color",
  transitionDuration: duration.control,
}).pipe(
  Style.when(When.hover, { borderColor: toneColors.borderStrong }),
  Style.when(When.focusVisible, focusRingDeclarations),
)

const topMetaRowStyle = Style.make({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[3],
  inlineSize: "100%",
})

const badgesRowStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  whiteSpace: "nowrap",
  gap: space[2],
})

const countPillStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  gap: space[1],
  paddingBlock: space[1],
  paddingInline: 0,
  whiteSpace: "nowrap",
  color: toneColors.foregroundMuted,
})

const usersIconStyle = Style.make({
  inlineSize: space[4],
  blockSize: space[4],
  flexShrink: 0,
})

const divergedPillStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  paddingBlock: space[1],
  paddingInline: space[2],
  borderRadius: radius.full,
  backgroundColor: tones.primary.ramp[200],
  color: tones.neutral.ramp[900],
})

const usersIcon = <Msg>(h: Html.H<Msg>): View.Input<Msg> =>
  h.svg
    .attr("viewBox", "0 0 24 24")
    .attr("fill", "currentColor")
    .attr("aria-hidden", "true")
    .pipe(css(usersIconStyle))
    .children(
      h.circle.attr("cx", "9").attr("cy", "6").attr("r", "4"),
      h.ellipse.attr("cx", "9").attr("cy", "17").attr("rx", "7").attr("ry", "4"),
      h.circle.attr("cx", "15").attr("cy", "6").attr("r", "3").attr("opacity", "0.4"),
      h.ellipse
        .attr("cx", "16")
        .attr("cy", "17")
        .attr("rx", "5")
        .attr("ry", "3")
        .attr("opacity", "0.4"),
    )

export interface OverviewClaimConfig<Msg, R = never> {
  readonly label: string
  readonly sourceCount: number
  readonly hasMultiplePerspectives?: boolean
  readonly body: ReadonlyArray<View.Input<Msg, R>>
  readonly onInspect: () => Msg
}

export const overviewClaim = <Msg, R = never>(
  h: Html.H<Msg>,
  config: OverviewClaimConfig<Msg, R>,
): View.Input<Msg, R> => {
  const sourceText = config.sourceCount === 1 ? "1 registro" : `${config.sourceCount} registros`

  return h.button
    .attr("type", "button")
    .pipe(css(rowButtonStyle))
    .on("click", config.onInspect)
    .children(
      h.div.pipe(css(topMetaRowStyle)).children(
        appText(h, {
          element: "span",
          appearance: "regular",
          weight: "semibold",
          styles: [Style.make({ color: tones.neutral.ramp[800] })],
          children: [config.label],
        }),
        h.div.pipe(css(badgesRowStyle)).children(
          config.hasMultiplePerspectives === true
            ? h.span.pipe(css(divergedPillStyle)).children(
                appText(h, {
                  element: "span",
                  appearance: "caption",
                  weight: "medium",
                  children: ["Visões distintas"],
                }),
              )
            : undefined,
          h.span.pipe(css(countPillStyle)).children(
            usersIcon(h),
            appText(h, {
              element: "span",
              appearance: "caption",
              children: [`${sourceText} →`],
            }),
          ),
        ),
      ),
      ...config.body,
    )
}
