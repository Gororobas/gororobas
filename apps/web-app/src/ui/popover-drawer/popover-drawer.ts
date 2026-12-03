import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { Schema } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Popover } from "effect/ui/kit"

import * as AppDrawer from "../app-drawer/view"
import {
  popoverBackdropStyle,
  popoverPanelStyle,
  popoverPositionerStyle,
} from "../app-popover/styles"
import { breakpoint, type Tone, toneStyle } from "../theme"

/** Wide screens with a precise pointer use a popover. Touch screens use a bottom drawer. */
const precisePointer = When.all(breakpoint.md, When.media("(hover: hover) and (pointer: fine)"))

const drawerOnlyStyle = Style.make({ display: "contents" }).pipe(
  Style.when(precisePointer, { display: "none" }),
)
const popoverOnlyStyle = Style.make({ display: "none" }).pipe(
  Style.when(precisePointer, { display: "contents" }),
)

export interface ViewInputs<Message = never> {
  readonly title: string
  readonly trigger: Readonly<{
    children: View.Children<Message, never>
    className: string
    ariaLabel?: string
    isDisabled?: boolean
  }>
  readonly toContent: () => View.Children<Message, never>
  readonly anchor?: {
    readonly placement: "bottom-start" | "bottom-end" | "top-start"
    readonly gap: number
    readonly padding: number
  }
  readonly panelClassName?: string
  readonly drawerSize?: AppDrawer.AppDrawerSize
  readonly tone?: Tone
}

export const OpenSurface = Schema.NullOr(Schema.Literals(["drawer", "popover"]))
export type OpenSurface = typeof OpenSurface.Type

interface Config<Message> extends ViewInputs<Message> {
  readonly id: string
  readonly open: OpenSurface
  readonly onOpenChange: (open: OpenSurface) => Message | undefined
}

export const popoverDrawer = <Message>(h: Html.H<Message>, config: Config<Message>) => {
  const trigger = h.button
    .class(config.trigger.className)
    .attr("type", "button")
    .attr("aria-label", config.trigger.ariaLabel)
    .disabled(config.trigger.isDisabled ?? false)
    .children(config.trigger.children)

  return h.div.children(
    h.div.pipe(css(drawerOnlyStyle)).children(
      AppDrawer.view(
        {
          id: `${config.id}-drawer`,
          open: config.open === "drawer",
          onOpenChange: (open) => config.onOpenChange(open ? "drawer" : null),
          trigger,
          title: config.title,
          size: config.drawerSize ?? "narrow",
          ...(config.tone === undefined ? {} : { tone: config.tone }),
          children: config.toContent(),
        },
        h,
      ),
    ),
    h.div.pipe(css(popoverOnlyStyle)).children(
      Popover(h, {
        key: `${config.id}-popover`,
        props: {
          id: `${config.id}-popover`,
          open: config.open === "popover",
          side: config.anchor?.placement === "top-start" ? "top" : "bottom",
          align: config.anchor?.placement === "bottom-end" ? "end" : "start",
          sideOffset: config.anchor?.gap ?? 6,
          collisionPadding: config.anchor?.padding ?? 8,
        },
        onEmit: {
          RequestedOpen: () => config.onOpenChange("popover"),
          RequestedClose: () => config.onOpenChange(null),
          Settled: () => undefined,
        },
        view: (popover) =>
          h.div.children(
            popover.trigger({ element: trigger }),
            popover.portal(h.div)?.children(
              popover.backdrop(h.div)?.pipe(css(popoverBackdropStyle)),
              popover
                .positioner(h.div)
                .pipe(css(popoverPositionerStyle))
                .children(
                  popover
                    .popup(h.div)
                    .class(config.panelClassName)
                    .attr("aria-label", config.title)
                    .pipe(
                      css(popoverPanelStyle, config.tone !== undefined && toneStyle(config.tone)),
                    )
                    .children(config.toContent()),
                ),
            ),
          ),
      }),
    ),
  )
}
