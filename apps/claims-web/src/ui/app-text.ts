import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Recipe, Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Match } from "effect"

import {
  fontSize,
  fontWeight,
  lineHeight,
  toneColors,
  toneStyle,
  type Tone,
} from "./theme/index.js"

export type AppTextAppearance =
  | "inherit"
  | "caption"
  | "footnote"
  | "regular"
  | "large"
  | "xl"
  | "xxl"
  | "display"

export type AppTextElement =
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "h5"
  | "h6"
  | "p"
  | "span"
  | "time"
  | "label"
  | "small"
  | "strong"
  | "em"
  | "blockquote"

export interface AppTextConfig<Msg, R = never> {
  readonly children: ReadonlyArray<View.Input<Msg, R>>
  readonly appearance?: AppTextAppearance
  readonly tone?: Tone | "inherit"
  readonly element?: AppTextElement
  readonly isMuted?: boolean
  readonly weight?: "inherit" | "regular" | "medium" | "semibold" | "bold"
  readonly lineHeight?: "inherit" | "tight" | "normal" | "relaxed"
  readonly italic?: boolean
  readonly forId?: string
  readonly dateTime?: string
  readonly styles?: ReadonlyArray<Style.Style>
}

export const appTextStyle = Recipe.make({
  name: "ClaimsAppText",
  base: {
    margin: 0,
    fontSize: fontSize.regular,
    fontWeight: fontWeight.regular,
    lineHeight: lineHeight.normal,
    overflowWrap: "break-word",
  },
  variants: {
    appearance: {
      inherit: { fontSize: "inherit", fontWeight: "inherit", lineHeight: "inherit" },
      caption: { fontSize: fontSize.caption },
      footnote: { fontSize: fontSize.footnote },
      regular: { fontSize: fontSize.regular },
      large: { fontSize: fontSize.large },
      xl: { fontSize: fontSize.xl },
      xxl: { fontSize: fontSize.xxl },
      display: { fontSize: fontSize.display },
    },
    muted: { true: { color: toneColors.foregroundMuted } },
    italic: { true: { fontStyle: "italic" } },
    weight: {
      inherit: { fontWeight: "inherit" },
      regular: { fontWeight: fontWeight.regular },
      medium: { fontWeight: fontWeight.medium },
      semibold: { fontWeight: fontWeight.semibold },
      bold: { fontWeight: fontWeight.bold },
    },
    lineHeight: {
      inherit: { lineHeight: "inherit" },
      tight: { lineHeight: lineHeight.tight },
      normal: { lineHeight: lineHeight.normal },
      relaxed: { lineHeight: lineHeight.relaxed },
    },
  },
  defaults: {
    appearance: "inherit",
    muted: false,
    italic: false,
    weight: "inherit",
    lineHeight: "inherit",
  },
})

const tonedTextStyle = Style.make({ color: toneColors.emphasis })

const defaultElementMap: Readonly<Record<AppTextAppearance, AppTextElement>> = {
  inherit: "span",
  caption: "span",
  footnote: "span",
  regular: "p",
  large: "p",
  xl: "h3",
  xxl: "h2",
  display: "h1",
}

const renderHeadingTag = <Msg, R>(params: {
  readonly h: Html.H<Msg>
  readonly element: "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
  readonly mergedStyle: Style.Style
  readonly children: ReadonlyArray<View.Input<Msg, R>>
}): View.Input<Msg, R> =>
  Match.value(params.element).pipe(
    Match.when("h1", () => params.h.h1.pipe(css(params.mergedStyle)).children(...params.children)),
    Match.when("h2", () => params.h.h2.pipe(css(params.mergedStyle)).children(...params.children)),
    Match.when("h3", () => params.h.h3.pipe(css(params.mergedStyle)).children(...params.children)),
    Match.when("h4", () => params.h.h4.pipe(css(params.mergedStyle)).children(...params.children)),
    Match.when("h5", () => params.h.h5.pipe(css(params.mergedStyle)).children(...params.children)),
    Match.when("h6", () => params.h.h6.pipe(css(params.mergedStyle)).children(...params.children)),
    Match.exhaustive,
  )

const renderBodyTag = <Msg, R>(params: {
  readonly h: Html.H<Msg>
  readonly element: "p" | "span" | "small" | "strong" | "em" | "blockquote" | "label" | "time"
  readonly mergedStyle: Style.Style
  readonly config: AppTextConfig<Msg, R>
}): View.Input<Msg, R> =>
  Match.value(params.element).pipe(
    Match.when("p", () =>
      params.h.p.pipe(css(params.mergedStyle)).children(...params.config.children),
    ),
    Match.when("span", () =>
      params.h.span.pipe(css(params.mergedStyle)).children(...params.config.children),
    ),
    Match.when("small", () =>
      params.h.small.pipe(css(params.mergedStyle)).children(...params.config.children),
    ),
    Match.when("strong", () =>
      params.h.strong.pipe(css(params.mergedStyle)).children(...params.config.children),
    ),
    Match.when("em", () =>
      params.h.em.pipe(css(params.mergedStyle)).children(...params.config.children),
    ),
    Match.when("blockquote", () =>
      params.h.blockquote.pipe(css(params.mergedStyle)).children(...params.config.children),
    ),
    Match.when("label", () => {
      const styledLabel = params.h.label.pipe(css(params.mergedStyle))

      return (
        params.config.forId !== undefined
          ? styledLabel.attr("for", params.config.forId)
          : styledLabel
      ).children(...params.config.children)
    }),
    Match.when("time", () => {
      const styledTime = params.h.time.pipe(css(params.mergedStyle))

      return (
        params.config.dateTime !== undefined
          ? styledTime.attr("datetime", params.config.dateTime)
          : styledTime
      ).children(...params.config.children)
    }),
    Match.exhaustive,
  )

const isHeadingTag = (tag: AppTextElement): tag is "h1" | "h2" | "h3" | "h4" | "h5" | "h6" =>
  tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6"

const resolveTextToneStyle = (params: {
  readonly baseStyle: Style.Style
  readonly tone: Tone | "inherit"
  readonly isMuted: boolean
  readonly extraStyle: Style.Style
}): Style.Style => {
  if (params.tone === "inherit") {
    return Style.merge(params.baseStyle, params.extraStyle)
  }

  const toneLayers = params.isMuted
    ? [params.baseStyle, toneStyle(params.tone), params.extraStyle]
    : [params.baseStyle, toneStyle(params.tone), tonedTextStyle, params.extraStyle]

  return Style.mergeAll(toneLayers)
}

export const appText = <Msg, R = never>(
  h: Html.H<Msg>,
  config: AppTextConfig<Msg, R>,
): View.Input<Msg, R> => {
  const appearance = config.appearance ?? "inherit"

  const element = config.element ?? defaultElementMap[appearance]

  const baseStyle = appTextStyle({
    appearance,
    muted: config.isMuted ?? false,
    italic: config.italic ?? false,
    weight: config.weight ?? "inherit",
    lineHeight: config.lineHeight ?? "inherit",
  })

  const withTone = resolveTextToneStyle({
    baseStyle,
    tone: config.tone ?? "inherit",
    isMuted: config.isMuted === true,
    extraStyle: Style.mergeAll(config.styles ?? []),
  })

  if (isHeadingTag(element)) {
    return renderHeadingTag({
      h,
      element,
      mergedStyle: withTone,
      children: config.children,
    })
  }

  return renderBodyTag({
    h,
    element,
    mergedStyle: withTone,
    config,
  })
}
