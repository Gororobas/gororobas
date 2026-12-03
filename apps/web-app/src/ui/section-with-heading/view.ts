import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { space } from "../theme"

export interface ViewConfig {
  readonly ariaLabel: string
  readonly heading: ReadonlyArray<View.Content<never>>
  readonly content: ReadonlyArray<View.Content<never>>
}

const sectionStyle = Style.make({ display: "grid", rowGap: space[3] })
const headingRowStyle = Style.make({ display: "flex", alignItems: "center", gap: space[2] })

export const view = <Message>(
  { ariaLabel, heading, content }: ViewConfig,
  h: Html.H<Message>,
): View.Content<Message> =>
  h.section
    .attr("aria-label", String(ariaLabel))
    .pipe(css(sectionStyle))
    .children([h.div.pipe(css(headingRowStyle)).children(heading), ...content])
