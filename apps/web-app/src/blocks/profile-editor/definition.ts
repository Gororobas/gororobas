import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { ProfileEditorSection } from "../../app/route"
import { Message, OutMessage } from "./message"
import { Model } from "./model"

/** The signed-in person's account: how they present themself, where they are, their settings. */
export const ProfileEditorDefinition = Html.component({
  name: "ProfileEditor",
  props: Schema.Struct({
    language: SupportedLanguage,
    section: ProfileEditorSection,
    sessionPhase: Schema.Literals(["Restoring", "SignedIn", "SignedOut"]),
  }),
  model: Model,
  message: Message,
  events: OutMessage,
  restore: false,
})
