import { Global, Style, When } from "@pleat/core"
import { Record } from "effect"

import {
  colorModeThemes,
  toneContextThemes,
  toneStyle,
  type ColorMode,
  type UserColorTheme,
} from "./color-theme.js"
import { hortaColorTheme } from "./color-themes/horta.js"
import { primitivesTheme } from "./primitives.js"

export {
  toneColors,
  tones,
  toneStyle,
  type ColorMode,
  type Tone,
  type UserColorTheme,
} from "./color-theme.js"

export {
  borderWidth,
  controlSize,
  duration,
  easing,
  fontFamily,
  fontSize,
  fontWeight,
  layer,
  lineHeight,
  measure,
  mediaBackdrop,
  onScrim,
  radius,
  scrim,
  space,
} from "./primitives.js"

export { blur } from "./effects.js"

export { breakpoint } from "./breakpoints.js"

export { viewport } from "./viewport.js"

export { visuallyHiddenStyle } from "./visually-hidden.js"

export const applyColorTheme = (colorTheme: UserColorTheme): void => {
  const modes = colorModeThemes(colorTheme)

  Global.theme(modes.Light)
  Global.theme(modes.Dark, { when: When.dark })
  Global.theme(toneContextThemes.neutral)
}

Global.theme(primitivesTheme)

applyColorTheme(hortaColorTheme)

const modeThemes = colorModeThemes(hortaColorTheme)

const colorModeStyles: Readonly<Record<ColorMode, Style.Style>> = {
  Light: Style.make({ ...Record.fromEntries(modeThemes.Light.declarations), colorScheme: "light" }),
  Dark: Style.make({ ...Record.fromEntries(modeThemes.Dark.declarations), colorScheme: "dark" }),
}

export const colorModeStyle = (mode: ColorMode): Style.Style =>
  Style.merge(colorModeStyles[mode], toneStyle("neutral"))
