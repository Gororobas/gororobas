import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, Option } from "effect"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { AppText } from "../app-text"
import { space } from "../theme"

const fieldStyle = Style.make({ display: "grid", rowGap: space[2] })

type Attributes = Readonly<Record<string, string | undefined>>

export interface AppFieldConfig<Message> {
  readonly label: string
  /** The label attributes, including the control's ID in `for`. */
  readonly labelAttributes: Attributes
  /** The control: an AppInput, an AppTextarea, or any other form control. */
  readonly control: View.Content<Message>
  readonly description?: string
  /** The description's attributes. When there is no description, they go on the error, so
   *  the control's `aria-describedby` points at it. */
  readonly descriptionAttributes?: Attributes
  readonly error?: Option.Option<string>
  readonly styles?: ReadonlyArray<Style.Style>
}

/** A labeled form control with an optional hint and error. */
export const view = <Message>(
  config: AppFieldConfig<Message>,
  h: Html.H<Message>,
): View.Content<Message> => {
  const descriptionAttributes = config.descriptionAttributes ?? {}

  return h.div.pipe(css(fieldStyle, ...(config.styles ?? []))).children([
    AppText.view(
      {
        element: "label",
        appearance: "footnote",
        weight: "medium",
        attributes: config.labelAttributes,
        children: [config.label],
      },
      h,
    ),
    config.control,
    ...(config.description === undefined
      ? []
      : [
          AppText.view(
            {
              element: "p",
              appearance: "footnote",
              isMuted: true,
              attributes: descriptionAttributes,
              children: [config.description],
            },
            h,
          ),
        ]),
    ...EffectArray.fromOption(
      Option.map(config.error ?? Option.none(), (error) =>
        AppText.view(
          {
            element: "p",
            appearance: "footnote",
            tone: "destructive",
            attributes: {
              ...(config.description === undefined ? descriptionAttributes : {}),
              role: "alert",
            },
            children: [error],
          },
          h,
        ),
      ),
    ),
  ])
}
