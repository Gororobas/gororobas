import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { Message, OutMessage } from "./message"
import { Model } from "./model"

export const AuthenticationDefinition = Html.component({
  name: "Authentication",
  props: Schema.Struct({ language: SupportedLanguage }),
  model: Model,
  message: Message,
  events: OutMessage,
  restore: false,
})
