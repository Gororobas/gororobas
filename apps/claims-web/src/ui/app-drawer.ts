import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"

import { appButton } from "./app-button.js"
import { appText } from "./app-text.js"
import {
  borderWidth,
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

const dialogStyle = Style.make({
  position: "fixed",
  inset: space[0],
  inlineSize: "100%",
  maxInlineSize: "100%",
  maxBlockSize: "90dvh",
  marginBlockStart: "auto",
  marginInline: "auto",
  padding: space[0],
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.borderStrong,
  borderStartStartRadius: radius.lg,
  borderStartEndRadius: radius.lg,
  backgroundColor: toneColors.backgroundCard,
  color: toneColors.foreground,
  overflow: "hidden",
  zIndex: layer.modal,
}).pipe(
  Style.when(breakpoint.md, {
    maxInlineSize: measure.form,
    marginBlock: "auto",
    borderRadius: radius.lg,
    maxBlockSize: "85dvh",
  }),
)

const backdropStyle = Style.make({
  position: "fixed",
  inset: space[0],
  backgroundColor: scrim,
  zIndex: layer.overlay,
})

const drawerHeaderStyle = Style.make({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[3],
  paddingBlock: space[4],
  paddingInline: space[5],
  borderBlockEndWidth: borderWidth.hairline,
  borderBlockEndStyle: "solid",
  borderBlockEndColor: toneColors.border,
  backgroundColor: toneColors.background,
})

const drawerBodyStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[4],
  padding: space[5],
  overflowY: "auto",
  maxBlockSize: "calc(85dvh - 5rem)",
})

const closeBadgeTextStyle = Style.make({
  color: "inherit",
})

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
): View.Input<Msg, R> => {
  if (!config.open) {
    return undefined
  }

  return h.div.pipe(css(toneStyle("neutral"))).children(
    h.div.pipe(css(backdropStyle)).on("click", config.onClose).attr("aria-hidden", "true"),
    h.dialog
      .modal(true)
      .pipe(css(dialogStyle, toneStyle("neutral")))
      .on("cancel", config.onClose, { preventDefault: true })
      .children(
        h.div.pipe(css(drawerHeaderStyle)).children(
          h.div.children(
            appText(h, {
              element: "h2",
              appearance: "large",
              weight: "bold",
              children: [config.title],
            }),
            config.subtitle !== undefined
              ? appText(h, {
                  element: "p",
                  appearance: "footnote",
                  isMuted: true,
                  children: [config.subtitle],
                })
              : undefined,
          ),
          appButton(h, {
            mode: "ghost",
            size: "sm",
            ariaLabel: "Fechar",
            onClick: config.onClose,
            children: [
              appText(h, {
                element: "span",
                weight: "bold",
                styles: [closeBadgeTextStyle],
                children: ["×"],
              }),
            ],
          }),
        ),
        h.div.pipe(css(drawerBodyStyle)).children(...config.children),
      ),
  )
}

export const scrimOverlayTagStyle = Style.make({
  backgroundColor: scrim,
  color: onScrim,
  paddingBlock: space[1],
  paddingInline: space[2],
  borderRadius: radius.full,
})
