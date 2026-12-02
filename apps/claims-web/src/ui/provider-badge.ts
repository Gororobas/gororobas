import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { ExternalProvider } from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"

import { appText } from "./app-text.js"
import { borderWidth, radius, space, tones } from "./theme/index.js"

const badgeBaseStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  gap: space[1],
  paddingBlock: space[1],
  paddingInline: space[2],
  borderRadius: radius.full,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
})

const providerStyles: Readonly<Record<ExternalProvider, Style.Style>> = {
  WIKIDATA: Style.make({
    backgroundColor: tones.secondary.ramp[100],
    borderColor: tones.secondary.ramp[300],
    color: tones.secondary.ramp[900],
  }),
  GBIF: Style.make({
    backgroundColor: tones.accent.ramp[100],
    borderColor: tones.accent.ramp[300],
    color: tones.accent.ramp[900],
  }),
  SYNTROPEDIA: Style.make({
    backgroundColor: tones.primary.ramp[100],
    borderColor: tones.primary.ramp[400],
    color: tones.primary.ramp[900],
  }),
}

const providerLabels: Readonly<Record<ExternalProvider, string>> = {
  WIKIDATA: "Wikidata",
  GBIF: "GBIF",
  SYNTROPEDIA: "Syntropedia",
}

export interface ProviderBadgeConfig {
  readonly provider: ExternalProvider
}

export const providerBadge = <Msg>(h: Html.H<Msg>, config: ProviderBadgeConfig): View.Input<Msg> =>
  h.span.pipe(css(badgeBaseStyle, providerStyles[config.provider])).children(
    appText(h, {
      element: "span",
      appearance: "caption",
      weight: "semibold",
      children: [providerLabels[config.provider]],
    }),
  )
