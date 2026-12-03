import { Color, Style, When } from "@pleat/core"

import { blur } from "../theme"
import { duration, radius, scrim, space, toneColors } from "../theme"

/** The dimmed layer behind modals and drawers. Fades with the dialog's transition states. */
export const dialogBackdropStyle = Style.make({
  position: "fixed",
  inset: 0,
  backgroundColor: scrim,
  backdropFilter: blur.dialog,
  transitionProperty: "opacity",
  transitionDuration: duration.moderate,
}).pipe(Style.when(When.closed, { opacity: 0 }))

/** The grab bar at the top of a bottom drawer. */
export const drawerHandleStyle = Style.make({
  inlineSize: space[10],
  blockSize: "0.375rem",
  borderRadius: radius.full,
  backgroundColor: Color.alpha(toneColors.foregroundMuted, 0.6),
})
