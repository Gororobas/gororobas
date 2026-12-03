import { Recipe, Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Drawer } from "effect/ui/kit"

import { dialogBackdropStyle, drawerHandleStyle } from "../app-dialog/styles"
import { appTextStyle } from "../app-text"
import {
  borderWidth,
  breakpoint,
  duration,
  easing,
  measure,
  layer,
  radius,
  space,
  toneColors,
  toneStyle,
  type Tone,
  viewport,
} from "../theme"

const viewportStyle = Style.make({ position: "fixed", inset: 0, zIndex: layer.modal })

/** `radius.lg`'s horizontal and vertical radii, as a single corner's longhand takes them. */
const SHEET_CORNER_RADIUS = "clamp(0.625rem, 4%, 1.25rem) clamp(0.625rem, 20%, 1.25rem)"

// A bottom sheet on phones; a centered dialog from `breakpoint.md` up. The headless drawer supplies its transition states.
export const appDrawerPanelStyle = Recipe.make({
  name: "AppDrawerPanel",
  base: Style.make({
    transform: `translateY(var(--drawer-swipe-movement-y, ${space[0]}))`,
    position: "fixed",
    insetInline: 0,
    insetBlockEnd: viewport.drawerKeyboardInset,
    display: "flex",
    flexDirection: "column",
    inlineSize: "100%",
    maxBlockSize: `min(85dvh, calc(100dvh - ${viewport.drawerKeyboardInset}))`,
    marginInline: "auto",
    // A bottom sheet rounds its top corners only. `radius.lg` is elliptical (`a / b`), which only
    // the `borderRadius` shorthand accepts, so these longhands spell its two radii out.
    borderStartStartRadius: SHEET_CORNER_RADIUS,
    borderStartEndRadius: SHEET_CORNER_RADIUS,
    cornerShape: "squircle",
    backgroundColor: toneColors.backgroundCard,
    color: toneColors.foreground,
    transitionProperty: "transform, opacity",
    transitionDuration: duration.moderate,
    transitionTimingFunction: easing.standard,
  }).pipe(
    Style.when(When.closed, { transform: "translateY(100%)" }),
    Style.when(breakpoint.md, {
      insetBlockEnd: "auto",
      insetBlockStart: "50%",
      inlineSize: `calc(100% - 2 * ${space[6]})`,
      borderRadius: radius.lg,
      transform: "translateY(-50%)",
    }),
    Style.when(When.all(When.closed, breakpoint.md), {
      transform: `translateY(calc(-50% + ${space[2]})) scale(0.95)`,
      opacity: 0,
    }),
  ),
  variants: {
    size: {
      narrow: { maxInlineSize: measure.narrow },
      form: { maxInlineSize: measure.form },
      prose: { maxInlineSize: measure.prose },
    },
  },
  defaults: { size: "form" },
})

const swipeAreaStyle = Style.make({
  display: "flex",
  flexShrink: 0,
  blockSize: space[8],
  alignItems: "center",
  justifyContent: "center",
  cursor: "grab",
}).pipe(
  Style.when(When.active, { cursor: "grabbing" }),
  Style.when(breakpoint.md, { display: "none" }),
)

const contentStyle = Style.make({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  gap: space[5],
  minBlockSize: 0,
  paddingInline: space[5],
  paddingBlockEnd: `calc(${space[6]} + ${viewport.safeAreaBottom})`,
}).pipe(Style.when(breakpoint.md, { padding: space[6] }))

const sectionedHeaderStyle = Style.make({
  borderBlockEnd: `${borderWidth.hairline} solid ${toneColors.border}`,
  paddingBlockEnd: space[5],
})
const descriptionStyle = Style.make({ marginBlockStart: space[2] })

const headerRowStyle = Style.make({ display: "flex", alignItems: "center", gap: space[3] })
const headerTextStyle = Style.make({ flex: 1, minInlineSize: 0 })

const headerActionsStyle = Style.make({
  display: "flex",
  flexShrink: 0,
  alignItems: "center",
  gap: space[2],
})

// The negative margin keeps children's focus rings inside the scroll container's clip.
const bodyStyle = Style.make({
  flex: 1,
  minBlockSize: 0,
  overflowY: "auto",
  overscrollBehavior: "contain",
  margin: `calc(-1 * ${space[1]})`,
  padding: space[1],
  outline: "none",
})

const footerStyle = Style.make({
  display: "flex",
  flexDirection: "column-reverse",
  gap: space[3],
}).pipe(Style.when(breakpoint.sm, { flexDirection: "row", justifyContent: "flex-end" }))

const sectionedFooterStyle = Style.make({
  borderBlockStart: `${borderWidth.hairline} solid ${toneColors.border}`,
  paddingBlockStart: space[4],
})

export type AppDrawerSize = "narrow" | "form" | "prose"

export interface AppDrawerConfig<Message> {
  readonly id: string
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => Message | undefined
  readonly trigger?: Html.Element<Message, never, Html.Events, HTMLButtonElement, "button">
  readonly title: string
  readonly description?: string
  readonly size?: AppDrawerSize
  readonly tone?: Tone
  /** Draws rules between header, body and footer, for drawers whose body scrolls. */
  readonly isSectioned?: boolean
  readonly children: View.Children<Message, never>
  /** Actions, stacked on phones (first child at the bottom) and in a row on wider screens. */
  readonly footer?: View.Children<Message, never>
  readonly headerActions?: View.Children<Message, never>
}

export const view = <Message>(config: AppDrawerConfig<Message>, h: Html.H<Message>) =>
  Drawer(h, {
    key: config.id,
    props: { id: config.id, open: config.open, virtualKeyboard: true },
    onEmit: {
      RequestedOpen: () => config.onOpenChange(true),
      RequestedClose: () => config.onOpenChange(false),
      Settled: () => undefined,
      Snapped: () => undefined,
    },
    view: (drawer) => {
      const trigger = config.trigger === undefined ? undefined : drawer.trigger(config.trigger)
      const portal = drawer.portal(h.div)
      const backdrop = drawer.backdrop(h.div)
      const viewport = drawer.viewport(h.div)
      const popup = drawer.popup(h.div)

      return h.div.children(
        trigger,
        portal?.pipe(css(config.tone !== undefined && toneStyle(config.tone))).children(
          backdrop?.pipe(css(dialogBackdropStyle)),
          viewport?.pipe(css(viewportStyle)).children(
            popup?.pipe(css(appDrawerPanelStyle({ size: config.size ?? "form" }))).children(
              h.div
                .attr("aria-hidden", "true")
                .pipe(css(swipeAreaStyle))
                .children(h.div.pipe(css(drawerHandleStyle))),
              drawer
                .content(h.div)
                .pipe(css(contentStyle))
                .children(
                  h.header
                    .pipe(css(headerRowStyle, config.isSectioned === true && sectionedHeaderStyle))
                    .children(
                      h.div.pipe(css(headerTextStyle)).children(
                        drawer
                          .title(h.h2)
                          .pipe(
                            css(
                              appTextStyle({
                                appearance: "xl",
                                weight: "semibold",
                                lineHeight: "tight",
                              }),
                            ),
                          )
                          .children(config.title),
                        config.description === undefined
                          ? undefined
                          : drawer
                              .description(h.p)
                              .pipe(
                                css(
                                  appTextStyle({
                                    appearance: "footnote",
                                    muted: true,
                                    lineHeight: "relaxed",
                                  }),
                                  descriptionStyle,
                                ),
                              )
                              .children(config.description),
                      ),
                      config.headerActions === undefined
                        ? undefined
                        : h.div.pipe(css(headerActionsStyle)).children(config.headerActions),
                    ),
                  drawer
                    .initialFocus(h.div)
                    .attr("tabindex", "-1")
                    .pipe(css(bodyStyle))
                    .children(config.children),
                  config.footer === undefined
                    ? undefined
                    : h.footer
                        .pipe(css(footerStyle, config.isSectioned === true && sectionedFooterStyle))
                        .children(config.footer),
                ),
            ),
          ),
        ),
      )
    },
  })
