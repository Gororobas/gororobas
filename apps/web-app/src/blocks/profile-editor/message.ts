import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { UiSchema } from "effect/ui"

import { DeviceLocation } from "../../lib/device-location"

export const Message = UiSchema.TaggedEnum({
  RequestedDeviceLocation: {},
  RequestedSignOut: {},
  ChoseLanguage: { language: SupportedLanguage },
  DeletedAccount: {},
  CompletedLocateDevice: { deviceLocation: DeviceLocation },
})

export const OutMessage = UiSchema.TaggedEnum({
  RequestedSignOut: {},
  ChoseLanguage: { language: SupportedLanguage },
  DeletedAccount: {},
})
