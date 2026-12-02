import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"

import { appText } from "./app-text.js"
import { focusRingDeclarations } from "./styles/focus-ring.js"
import { borderWidth, duration, radius, space, toneColors, tones } from "./theme/index.js"

const rowButtonStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[2],
  inlineSize: "100%",
  textAlign: "start",
  padding: space[4],
  borderRadius: radius.lg,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.border,
  backgroundColor: toneColors.backgroundCard,
  cursor: "pointer",
  transitionProperty: "background-color, border-color",
  transitionDuration: duration.control,
}).pipe(
  Style.when(When.hover, {
    backgroundColor: toneColors.hover,
    borderColor: toneColors.borderStrong,
  }),
  Style.when(When.focusVisible, focusRingDeclarations),
)

const topMetaRowStyle = Style.make({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[2],
  inlineSize: "100%",
})

const badgesRowStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  gap: space[2],
})

const countPillStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  gap: space[1],
  paddingBlock: space[1],
  paddingInline: space[2],
  borderRadius: radius.full,
  backgroundColor: toneColors.backgroundMuted,
  color: toneColors.foregroundMuted,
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
          appearance: "caption",
          weight: "semibold",
          isMuted: true,
          children: [config.label.toUpperCase()],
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
