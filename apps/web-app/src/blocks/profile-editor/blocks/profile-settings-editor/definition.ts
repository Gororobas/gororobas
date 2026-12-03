import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { Message, OutMessage } from "./message"
import { Model } from "./model"

/** Who sees the signed-in person's profile and what they save, their language and their account. */
export const ProfileSettingsEditorDefinition = Html.component({
  name: "ProfileSettingsEditor",
  props: Schema.Struct({ language: SupportedLanguage }),
  model: Model,
  message: Message,
  events: OutMessage,
  restore: false,
})
