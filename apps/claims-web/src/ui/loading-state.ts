import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"

import { appText } from "./app-text.js"
import { borderWidth, radius, space, toneColors } from "./theme/index.js"

const skeletonCardStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[2],
  padding: space[4],
  borderRadius: radius.lg,
  borderWidth: borderWidth.hairline,
  borderStyle: "dashed",
  borderColor: toneColors.borderStrong,
  backgroundColor: toneColors.backgroundCard,
  opacity: 0.75,
})

const skeletonBarStyle = Style.make({
  inlineSize: "60%",
  blockSize: space[4],
  borderRadius: radius.sm,
  backgroundColor: toneColors.backgroundMuted,
})

export interface LoadingStateConfig {
  readonly label: string
}

export const loadingPropertySkeleton = <Msg>(
  h: Html.H<Msg>,
  config: LoadingStateConfig,
): View.Input<Msg> =>
  h.div.pipe(css(skeletonCardStyle)).children(
    appText(h, {
      element: "span",
      appearance: "caption",
      isMuted: true,
      weight: "medium",
      children: [config.label],
    }),
    h.div.pipe(css(skeletonBarStyle)).attr("aria-hidden", "true"),
  )
