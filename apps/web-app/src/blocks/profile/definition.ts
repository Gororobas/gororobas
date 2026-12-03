import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Handle } from "@gororobas/domain/common/primitives"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { ProfileTab } from "../../app/route"
import { Message } from "./message"
import { Model } from "./model"

export const ProfileDefinition = Html.component({
  name: "Profile",
  props: Schema.Struct({
    handle: Handle,
    language: SupportedLanguage,
    tab: ProfileTab,
    maybeToday: Schema.Option(Schema.DateTimeUtc),
  }),
  model: Model,
  message: Message,
  restore: false,
})
