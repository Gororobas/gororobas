import { Recipe, Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { _parts, serializeVars } from "blobatar/internal"
import { Option } from "effect"
import { View } from "effect/ui"
import { Html } from "effect/ui/html"

import { svgContent } from "../svg-content"
import { controlSize, radius } from "../theme"

export type ProfileAvatarSize = "inline" | "compact" | "standard" | "large" | "profile"

const avatarStyle = Recipe.make({
  base: {
    display: "block",
    aspectRatio: "1",
    flexShrink: 0,
    borderRadius: radius.full,
    objectFit: "cover",
  },
  variants: {
    size: {
      /** Beside a line of text, such as a photo's credit. */
      inline: { inlineSize: "1.5em" },
      compact: { inlineSize: controlSize.sm },
      standard: { inlineSize: controlSize.lg },
      large: { inlineSize: "5rem" },
      profile: { inlineSize: "clamp(8rem, 10cqw, 10rem)" },
    },
  },
  defaults: { size: "standard" },
})

export const profileAvatar = <Message>(
  {
    name,
    maybePhotoUrl,
    size,
  }: Readonly<{ name: string; maybePhotoUrl: Option.Option<string>; size: ProfileAvatarSize }>,
  h: Html.H<Message>,
): View.Content<Message> => {
  if (Option.isSome(maybePhotoUrl)) {
    return h.img
      .attr("src", String(maybePhotoUrl.value))
      .attr("alt", String(name))
      .pipe(css(avatarStyle({ size })))
  }

  const parts = _parts(name, { animate: "always" })

  return h.svg
    .attr("xmlns", "http://www.w3.org/2000/svg")
    .attr("viewBox", "0 0 100 100")
    .attr("aria-label", String(name))
    .pipe(css(avatarStyle({ size }), Style.make({ transform: "scale(1.25)" })))
    .children([
      new Html.Element<Message>("title").children([name]),
      ...(parts.bg
        ? [h.path.attr("d", String(parts.bg.d)).attr("fill", String(parts.bg.fill))]
        : []),
      h.g
        .class(parts.cls ?? "")
        .attr("style", serializeVars(parts.vars ?? {}))
        .children(svgContent(parts.inner)),
    ])
}
