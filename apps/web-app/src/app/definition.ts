import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { Message } from "./message"
import { Model } from "./model"

export const Flags = Schema.Struct({
  language: SupportedLanguage,
  maybeUnavailableLanguage: Schema.Option(SupportedLanguage),
})

export const Application = Html.component({
  name: "Gororobas",
  props: Schema.Struct({ flags: Flags, initialUrl: Schema.String }),
  model: Model,
  message: Message,
  restore: false,
})
