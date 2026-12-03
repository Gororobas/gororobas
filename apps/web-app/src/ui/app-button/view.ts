import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Predicate } from "effect"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { AppText } from "../app-text"
import { toneStyle } from "../theme"
import { appButtonStyle } from "./styles"

export type AppButtonTone =
  | "inherit"
  | "primary"
  | "secondary"
  | "accent"
  | "neutral"
  | "destructive"

export type AppButtonMode = "bleed" | "default" | "outline" | "faded"
export type AppButtonSize = "sm" | "md" | "lg"

export interface AppButtonConfig<Message> {
  readonly children: ReadonlyArray<View.Content<Message> | string>
  readonly className?: string
  readonly styles?: ReadonlyArray<Style.Style>
  readonly tone?: AppButtonTone
  readonly mode?: AppButtonMode
  readonly size?: AppButtonSize
  readonly href?: string
  readonly onClick?: Message
  readonly isDisabled?: boolean
  readonly isFullWidth?: boolean
  readonly type?: "button" | "submit" | "reset"
  readonly isAutofocus?: boolean
  readonly ariaLabel?: string
  readonly ariaCurrent?: "true" | "false" | "page"
  readonly title?: string
  readonly attributes?: Readonly<Record<string, string | undefined>>
}

export const view = <Message>(
  config: AppButtonConfig<Message>,
  h: Html.H<Message>,
): View.Content<Message> => {
  const tone = config.tone ?? "inherit"
  const mode = config.mode ?? "default"
  const size = config.size ?? "md"
  const child = config.children[0]

  const isIconOnly =
    config.children.length === 1 &&
    child !== undefined &&
    child !== null &&
    !Predicate.isString(child) &&
    "tag" in child &&
    child.tag === "svg"

  const children = config.children.map((value) =>
    Predicate.isString(value)
      ? AppText.view({ appearance: "inherit", element: "span", children: [value] }, h)
      : value,
  )

  const styling = css(
    appButtonStyle({ mode, size, isFullWidth: config.isFullWidth ?? false, isIconOnly }),
    tone !== "inherit" && toneStyle(tone),
    ...(config.styles ?? []),
  )

  const attributes = {
    ...config.attributes,
    "aria-label": config.ariaLabel,
    "aria-current": config.ariaCurrent,
    title: config.title,
  }

  if (config.href !== undefined) {
    return h.a
      .attrs(attributes)
      .class(config.className)
      .pipe(styling)
      .attr("href", config.href)
      .attr("aria-disabled", config.isDisabled ? "true" : undefined)
      .attr("data-disabled", config.isDisabled ? "" : undefined)
      .children(children)
  }

  const button = h.button
    .attrs(attributes)
    .class(config.className)
    .pipe(styling)
    .attr("type", config.type ?? "button")
    .disabled(config.isDisabled ?? false)
    .attr("autofocus", config.isAutofocus ? "" : undefined)

  return (config.onClick === undefined ? button : button.on("click", config.onClick)).children(
    children,
  )
}
