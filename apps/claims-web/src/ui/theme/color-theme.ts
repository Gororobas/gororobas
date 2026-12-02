import { Style, Theme, Token } from "@pleat/core"
import { Record } from "effect"

const rampSpec = {
  50: Token.color,
  100: Token.color,
  200: Token.color,
  300: Token.color,
  400: Token.color,
  500: Token.color,
  600: Token.color,
  700: Token.color,
  800: Token.color,
  900: Token.color,
  950: Token.color,
}

const toneColorSpec = {
  ramp: rampSpec,
  shade: rampSpec,
  foreground: Token.color,
  foregroundMuted: Token.color,
  emphasis: Token.color,
  background: Token.color,
  backgroundCard: Token.color,
  backgroundMuted: Token.color,
  border: Token.color,
  borderStrong: Token.color,
  controlBorder: Token.color,
  hover: Token.color,
  pressed: Token.color,
  focus: Token.color,
  tint: Token.color,
  link: Token.color,
  action: {
    background: Token.color,
    foreground: Token.color,
    hover: Token.color,
    pressed: Token.color,
  },
  selected: {
    background: Token.color,
    foreground: Token.color,
    border: Token.color,
    hover: Token.color,
  },
}

export const tones = Token.make(
  {
    primary: toneColorSpec,
    secondary: toneColorSpec,
    accent: toneColorSpec,
    neutral: toneColorSpec,
    destructive: toneColorSpec,
  },
  { prefix: "gororobas-" },
)

export const toneColors = Token.make(toneColorSpec, { prefix: "gororobas-tone-" })

export type Tone = keyof typeof tones

export type ColorMode = "Light" | "Dark"

export interface UserColorTheme {
  readonly light: Theme.Values<typeof tones>
  readonly dark: Theme.Values<typeof tones>
}

export const colorModeThemes = (
  colorTheme: UserColorTheme,
): Readonly<Record<ColorMode, Theme.Theme>> => ({
  Light: Theme.make(tones, colorTheme.light),
  Dark: Theme.make(tones, colorTheme.dark),
})

const toneContextTheme = (tone: Tone): Theme.Theme => Theme.make(toneColors, tones[tone])

export const toneContextThemes: Readonly<Record<Tone, Theme.Theme>> = {
  primary: toneContextTheme("primary"),
  secondary: toneContextTheme("secondary"),
  accent: toneContextTheme("accent"),
  neutral: toneContextTheme("neutral"),
  destructive: toneContextTheme("destructive"),
}

const themeStyle = (theme: Theme.Theme): Style.Style =>
  Style.make(Record.fromEntries(theme.declarations))

const toneStyles: Readonly<Record<Tone, Style.Style>> = Record.map(toneContextThemes, themeStyle)

export const toneStyle = (tone: Tone): Style.Style => toneStyles[tone]
