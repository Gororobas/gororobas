import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Drawer } from "effect/ui/kit"

import { appText } from "./app-text.js"
import {
  breakpoint,
  layer,
  measure,
  onScrim,
  radius,
  scrim,
  space,
  toneColors,
  toneStyle,
} from "./theme/index.js"

const backdropStyle = Style.make({
  position: "fixed",
  inset: space[0],
  backgroundColor: scrim,
  opacity: "calc(1 - var(--drawer-swipe-progress, 0))",
  zIndex: layer.overlay,
})

const viewportStyle = Style.make({
  position: "fixed",
  inset: space[0],
  display: "flex",
  alignItems: "flex-end",
  justifyContent: "center",
  zIndex: layer.modal,
}).pipe(Style.when(breakpoint.md, { alignItems: "center" }))

const popupStyle = Style.make({
  inlineSize: "100%",
  maxInlineSize: "100%",
  maxBlockSize: "90dvh",
  display: "flex",
  flexDirection: "column",
  borderStartStartRadius: radius.lg,
  borderStartEndRadius: radius.lg,
  backgroundColor: toneColors.backgroundCard,
  color: toneColors.foreground,
  overflow: "hidden",
  transform: "translateY(var(--drawer-swipe-movement-y, 0))",
}).pipe(
  Style.when(breakpoint.md, {
    maxInlineSize: measure.form,
    maxBlockSize: "85dvh",
    borderRadius: radius.lg,
  }),
)

const grabberStyle = Style.make({
  alignSelf: "center",
  flexShrink: 0,
  inlineSize: space[10],
  blockSize: space[1],
  marginBlockStart: space[2],
  borderRadius: radius.full,
  backgroundColor: toneColors.borderStrong,
})

const drawerHeaderStyle = Style.make({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: space[3],
  paddingBlock: space[4],
  paddingInline: space[5],
})

const drawerBodyStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[4],
  paddingBlockStart: space[0],
  paddingBlockEnd: space[5],
  paddingInline: space[5],
  overflowY: "auto",
})

const titleResetStyle = Style.make({ margin: space[0] })

export interface AppDrawerConfig<Msg, R = never> {
  readonly open: boolean
  readonly title: string
  readonly subtitle?: string
  readonly onClose: () => Msg
  readonly children: ReadonlyArray<View.Input<Msg, R>>
}

export const appDrawer = <Msg, R = never>(
  h: Html.H<Msg>,
  config: AppDrawerConfig<Msg, R>,
): View.Input<Msg, R> =>
  Drawer(h, {
    key: `drawer:${config.title}`,
    props: { open: config.open },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => config.onClose(),
      Settled: () => undefined,
      Snapped: () => undefined,
    },
    view: (drawer) => {
      const portal = drawer.portal(h.div)
      const backdrop = drawer.backdrop(h.div)
      const viewport = drawer.viewport(h.div)
      const popup = drawer.popup(h.div)

      if (
        portal === undefined ||
        backdrop === undefined ||
        viewport === undefined ||
        popup === undefined
      ) {
        return View.text("")
      }

      return portal.pipe(css(toneStyle("neutral"))).children(
        backdrop.pipe(css(backdropStyle)),
        viewport.pipe(css(viewportStyle)).children(
          popup.pipe(css(popupStyle)).children(
            h.div.pipe(css(grabberStyle)).attr("aria-hidden", "true"),
            h.div.pipe(css(drawerHeaderStyle)).children(
              h.div.children(
                drawer
                  .title(h.h2)
                  .pipe(css(titleResetStyle))
                  .children(
                    appText(h, {
                      element: "span",
                      appearance: "xl",
                      weight: "semibold",
                      children: [config.title],
                    }),
                  ),
                config.subtitle !== undefined
                  ? drawer
                      .description(h.p)
                      .pipe(css(titleResetStyle))
                      .children(
                        appText(h, {
                          element: "span",
                          appearance: "footnote",
                          isMuted: true,
                          children: [config.subtitle],
                        }),
                      )
                  : undefined,
              ),
              drawer.close(h.button).attr("aria-label", "Fechar").children("×"),
            ),
            drawer
              .content(h.div)
              .pipe(css(drawerBodyStyle))
              .children(...config.children),
          ),
        ),
      )
    },
  })

export const scrimOverlayTagStyle = Style.make({
  backgroundColor: scrim,
  color: onScrim,
  paddingBlock: space[1],
  paddingInline: space[2],
  borderRadius: radius.full,
})
