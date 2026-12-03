import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Option } from "effect"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { Chip } from "../chip"
import { cardBleedStyle } from "../section-card"
import { overflowFadeStyle } from "../styles/overflow-fade"
import { space } from "../theme"

const chipRowStyle = Style.make({
  display: "flex",
  gap: space[2],
  overflowX: "auto",
  scrollbarWidth: "none",
  paddingBlock: space[1],
}).pipe(Style.merge(overflowFadeStyle))

export type FilterChipsConfig<Value, Message> = Readonly<{
  label: string
  /** The chip that clears the filter, such as "All". */
  allLabel: string
  options: ReadonlyArray<readonly [Value, string]>
  selected: Option.Option<Value>
  toMessage: (value: Option.Option<Value>) => Message
}>

/** Chips that narrow a list in place: "All" first, then one per value. */
export const view = <Value, Message>(
  config: FilterChipsConfig<Value, Message>,
  h: Html.H<Message>,
): View.Content<Message> =>
  h.div
    .attr("role", "group")
    .attr("aria-label", String(config.label))
    .pipe(css(chipRowStyle, cardBleedStyle))
    .children([
      Chip.view(
        {
          label: config.allLabel,
          appearance: Option.isNone(config.selected) ? "selectedOption" : "option",
          isPressed: Option.isNone(config.selected),
          onClick: config.toMessage(Option.none()),
        },
        h,
      ),
      ...config.options.map(([value, label]) =>
        Chip.view(
          {
            label,
            appearance: Option.contains(config.selected, value) ? "selectedOption" : "option",
            isPressed: Option.contains(config.selected, value),
            onClick: config.toMessage(Option.some(value)),
          },
          h,
        ),
      ),
    ])
