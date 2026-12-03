import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { AppButton } from "../app-button"
import { overflowFadeStyle } from "../styles/overflow-fade"
import { breakpoint, space, toneColors, tones } from "../theme"

/** Scrolls sideways on small screens, bleeding to the page's edges and fading where choices
 *  continue; wraps on wide ones. */
export const choiceRowStyle = Style.make({
  display: "flex",
  alignItems: "center",
  gap: space[2],
  overflowX: "auto",
  scrollbarWidth: "none",
  paddingBlock: space[1],
  marginInline: `calc(-1 * ${space[4]})`,
  paddingInline: space[4],
}).pipe(
  Style.merge(overflowFadeStyle),
  Style.when(breakpoint.sm, { marginInline: `calc(-1 * ${space[6]})`, paddingInline: space[6] }),
  Style.when(breakpoint.md, {
    flexWrap: "wrap",
    overflowX: "visible",
    marginInline: 0,
    paddingInline: 0,
  }),
)

// NOTE: Faded buttons fill with their tone's background, which for neutral is the page's own
// color; choices use the muted step so unselected ones still read as buttons.
const choiceStyle = Style.make({
  flexShrink: 0,
  backgroundColor: toneColors.backgroundMuted,
  borderColor: toneColors.backgroundMuted,
})

const selectedChoiceStyle = Style.make({
  backgroundColor: tones.primary.shade[300],
  borderColor: tones.primary.shade[300],
})

export type Choice<Message> = Readonly<
  {
    label: string
    isSelected: boolean
  } & ({ href: string } | { onClick: Message })
>

/** Picks one of a few exclusive options: the chosen one in the primary tone, the rest neutral. */
export const choices = <Message>(
  { options }: Readonly<{ options: ReadonlyArray<Choice<Message>> }>,
  h: Html.H<Message>,
): ReadonlyArray<View.Content<Message>> =>
  options.map((option) =>
    AppButton.view(
      {
        children: [option.label],
        ...("href" in option
          ? { href: option.href, ariaCurrent: option.isSelected ? "true" : "false" }
          : {
              onClick: option.onClick,
              attributes: { "aria-pressed": String(String(option.isSelected)) },
            }),
        tone: option.isSelected ? "primary" : "neutral",
        mode: "faded",
        size: "sm",
        styles: [choiceStyle, ...(option.isSelected ? [selectedChoiceStyle] : [])],
      },
      h,
    ),
  )

/** A labelled row of {@link choices}, optionally followed by more controls. */
export const view = <Message>(
  {
    label,
    options,
    leading = [],
    trailing = [],
  }: Readonly<{
    label: string
    options: ReadonlyArray<Choice<Message>>
    leading?: ReadonlyArray<View.Content<Message>>
    trailing?: ReadonlyArray<View.Content<Message>>
  }>,
  h: Html.H<Message>,
): View.Content<Message> =>
  h.div
    .attr("role", "group")
    .attr("aria-label", String(label))
    .pipe(css(choiceRowStyle))
    .children([...leading, ...choices({ options }, h), ...trailing])
