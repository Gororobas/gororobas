import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { textControlStyle } from "./view"

const textareaStyle = Style.make({ resize: "vertical", minBlockSize: "5rem" })

export interface AppTextareaConfig<Message> {
  /** The textarea with its value, attributes and events. */
  readonly textarea: Html.Tags<Message>["textarea"]
  readonly styles?: ReadonlyArray<Style.Style>
}

/** A multi-line text control that grows vertically when dragged. */
export const view = <Message>(
  config: AppTextareaConfig<Message>,
  _h: Html.H<Message>,
): View.Content<Message> =>
  config.textarea.pipe(css(textControlStyle, textareaStyle, ...(config.styles ?? [])))
