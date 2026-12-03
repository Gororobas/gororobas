import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { appText } from "./app-text.js"
import { borderWidth, radius, space, toneColors, tones } from "./theme/index.js"

const distributionRowStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[2],
  padding: space[3],
  borderRadius: radius.md,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.border,
  backgroundColor: toneColors.background,
})

const bucketRowStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[1],
})

const trackBarStyle = Style.make({
  inlineSize: "100%",
  blockSize: space[2],
  borderRadius: radius.full,
  backgroundColor: toneColors.backgroundMuted,
  overflow: "hidden",
})

const fillBarStyle = Style.make({
  blockSize: "100%",
  borderRadius: radius.full,
  backgroundColor: tones.secondary.ramp[600],
})

const itemHeaderStyle = Style.make({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[2],
})

export interface DistributionBucket {
  readonly label: string
  readonly count: number
  readonly percentage: number
}

export interface ResponseDistributionConfig {
  readonly buckets: ReadonlyArray<DistributionBucket>
}

export const responseDistribution = <Msg>(
  h: Html.H<Msg>,
  config: ResponseDistributionConfig,
): View.Input<Msg> =>
  h.div.pipe(css(distributionRowStyle)).children(
    ...EffectArray.map(config.buckets, (bucket, index) =>
      h.div
        .key(`bucket:${bucket.label}:${index}`)
        .pipe(css(bucketRowStyle))
        .children(
          h.div.pipe(css(itemHeaderStyle)).children(
            appText(h, {
              element: "span",
              appearance: "footnote",
              weight: "medium",
              children: [bucket.label],
            }),
            appText(h, {
              element: "span",
              appearance: "caption",
              isMuted: true,
              children: [`${bucket.count} (${Math.round(bucket.percentage)}%)`],
            }),
          ),
          h.div
            .pipe(css(trackBarStyle))
            .children(
              h.div
                .pipe(css(fillBarStyle))
                .style({ width: `${Math.max(4, Math.min(100, bucket.percentage))}%` }),
            ),
        ),
    ),
  )
