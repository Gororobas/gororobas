import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { AppText } from "../app-text"
import type { IconConfig } from "../icons"
import { space, tones } from "../theme"

export interface ViewConfig<Message> {
  readonly title: string
  readonly icon: (config?: IconConfig) => View.Content<Message>
  /** `h1` when the section is the whole page. */
  readonly element?: "h1" | "h2"
}

const headingStyle = Style.make({ display: "flex", alignItems: "center", gap: space[2] })

export const view = <Message>(
  { title, icon, element = "h2" }: ViewConfig<Message>,
  h: Html.H<Message>,
): View.Content<Message> =>
  h.div.pipe(css(headingStyle)).children([
    icon({
      size: "lg",
      tone: "accent",
      mode: "duotone",
    }),
    AppText.view(
      {
        element,
        appearance: "xl",
        tone: "secondary",
        weight: "semibold",
        lineHeight: "normal",
        styles: [Style.make({ color: tones.secondary.emphasis })],
        children: [title],
      },
      h,
    ),
  ])
