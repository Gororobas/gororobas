import "@fontsource-variable/alan-sans"
import { type Declarations, Global, When } from "@pleat/core"
import { Array as EffectArray } from "effect"

import { toneColors } from "./color-theme.js"
import { fontFamily } from "./primitives.js"

const boxReset = {
  boxSizing: "border-box",
  margin: 0,
  padding: 0,
  border: "0 solid",
  borderColor: toneColors.border,
  outlineColor: `color-mix(in srgb, ${toneColors.focus} 50%, transparent)`,
} satisfies Declarations

const controlReset = {
  font: "inherit",
  fontFeatureSettings: "inherit",
  fontVariationSettings: "inherit",
  letterSpacing: "inherit",
  color: "inherit",
  borderRadius: 0,
  backgroundColor: "transparent",
  opacity: 1,
} satisfies Declarations

const globalRules: ReadonlyArray<readonly [string, Declarations]> = [
  ["*, ::after, ::before, ::backdrop", boxReset],
  [
    "html, :host",
    {
      lineHeight: 1.5,
      WebkitTextSizeAdjust: "100%",
      tabSize: 4,
      fontFamily: fontFamily.body,
      WebkitTapHighlightColor: "transparent",
      colorScheme: "light dark",
      overscrollBehaviorY: "none",
    },
  ],
  [
    "body",
    {
      minBlockSize: "100svh",
      overscrollBehaviorY: "none",
      backgroundColor: toneColors.background,
      color: toneColors.foreground,
      WebkitFontSmoothing: "antialiased",
      MozOsxFontSmoothing: "grayscale",
    },
  ],
  ["hr", { blockSize: 0, color: "inherit", borderBlockStartWidth: "1px" }],
  ["h1, h2, h3, h4, h5, h6", { fontSize: "inherit", fontWeight: "inherit" }],
  ["a", { color: "inherit", textDecoration: "inherit" }],
  ["b, strong", { fontWeight: "bolder" }],
  ["code, kbd, samp, pre", { fontFamily: fontFamily.code, fontSize: "1em" }],
  ["small", { fontSize: "80%" }],
  ["ol, ul, menu", { listStyle: "none" }],
  ["img, svg, video, canvas", { display: "block", verticalAlign: "middle" }],
  ["img, video", { maxInlineSize: "100%", blockSize: "auto" }],
  ["button, input, select, optgroup, textarea", controlReset],
  ["[hidden]:where(:not([hidden=until-found]))", { display: "none" }],
  [
    "button, a, input, textarea, select",
    { WebkitTapHighlightColor: "transparent", touchAction: "manipulation" },
  ],
  ["button, [role=button]", { userSelect: "none", WebkitUserSelect: "none" }],
]

EffectArray.forEach(globalRules, ([selector, declarations]) => {
  Global.rule(selector, declarations)
})

Global.rule("::file-selector-button", boxReset, {
  when: When.supports("selector(::file-selector-button)"),
})
