import { DeviceLocation } from "../../lib/device-location"
import { LocateDevice } from "./command"
import { ProfileEditorComposition } from "./composition"
import { OutMessage } from "./message"

export const update = ProfileEditorComposition.update({
  RequestedDeviceLocation: ($) =>
    $.evolve({ deviceLocation: DeviceLocation.Locating() }).run(LocateDevice.make()),
  CompletedLocateDevice: ($, { deviceLocation }) => $.evolve({ deviceLocation }),
  RequestedSignOut: ($) => $.emit(OutMessage.RequestedSignOut()),
  ChoseLanguage: ($, { language }) => $.emit(OutMessage.ChoseLanguage({ language })),
  DeletedAccount: ($) => $.emit(OutMessage.DeletedAccount()),
})
