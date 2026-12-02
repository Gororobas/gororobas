import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { ProfileRecord } from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray } from "effect"

import { appText } from "./app-text.js"
import {
  borderWidth,
  fontSize,
  fontWeight,
  radius,
  space,
  toneColors,
  tones,
} from "./theme/index.js"

const avatarCircleStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  inlineSize: space[8],
  blockSize: space[8],
  borderRadius: radius.full,
  backgroundColor: tones.accent.ramp[200],
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: tones.accent.ramp[400],
  color: tones.accent.ramp[900],
  fontSize: fontSize.caption,
  fontWeight: fontWeight.bold,
  flexShrink: 0,
})

const profilePillStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  gap: space[2],
})

const stackStyle = Style.make({
  display: "flex",
  flexDirection: "column",
})

const computeInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean)

  return EffectArray.match(parts, {
    onEmpty: () => "?",
    onNonEmpty: (nonEmpty) => {
      const first = EffectArray.headNonEmpty(nonEmpty).slice(0, 1)

      const second = nonEmpty.slice(1, 2)[0]?.slice(0, 1) ?? ""

      return `${first}${second}`.toUpperCase()
    },
  })
}

export interface ProfileAvatarConfig {
  readonly profile: ProfileRecord
  readonly showHandle?: boolean
}

export const profileAvatar = <Msg>(h: Html.H<Msg>, config: ProfileAvatarConfig): View.Input<Msg> =>
  h.div.pipe(css(profilePillStyle)).children(
    h.span.pipe(css(avatarCircleStyle)).children(computeInitials(config.profile.name)),
    h.div.pipe(css(stackStyle)).children(
      appText(h, {
        element: "span",
        appearance: "footnote",
        weight: "semibold",
        styles: [Style.make({ color: toneColors.foreground })],
        children: [config.profile.name],
      }),
      config.showHandle !== false
        ? appText(h, {
            element: "span",
            appearance: "caption",
            isMuted: true,
            children: [`@${config.profile.handle}`],
          })
        : undefined,
    ),
  )
