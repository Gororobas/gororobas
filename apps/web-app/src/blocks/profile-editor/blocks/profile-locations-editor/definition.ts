import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { DeviceLocation } from "../../../../lib/device-location"
import { Message, OutMessage } from "./message"
import { Model } from "./model"

/** The signed-in person's location timeline: add, edit and remove where they are and have been. */
export const ProfileLocationsEditorDefinition = Html.component({
  name: "ProfileLocationsEditor",
  props: Schema.Struct({ language: SupportedLanguage, deviceLocation: DeviceLocation }),
  model: Model,
  message: Message,
  events: OutMessage,
  restore: false,
})
