import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { Message } from "./message"
import { Model } from "./model"

/** How the signed-in person presents themself: name, handle, photo and bio. */
export const ProfileAboutEditorDefinition = Html.component({
  name: "ProfileAboutEditor",
  props: Schema.Struct({ language: SupportedLanguage }),
  model: Model,
  message: Message,
  restore: false,
})
