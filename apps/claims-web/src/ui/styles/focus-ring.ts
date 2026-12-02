import { type Declarations, Style, When } from "@pleat/core"

import { borderWidth, toneColors } from "../theme/index.js"

export const focusRingDeclarations = {
  outline: `${borderWidth.strong} solid ${toneColors.focus}`,
  outlineOffset: borderWidth.strong,
} satisfies Declarations

export const focusRingStyle = Style.make({ outline: "none" }).pipe(
  Style.when(When.focusVisible, focusRingDeclarations),
)
