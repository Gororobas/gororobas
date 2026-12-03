import { DeviceLocation } from "../../lib/device-location"
import { ProfileEditorComposition } from "./composition"

export const init = ProfileEditorComposition.init((_$) => {
  return { deviceLocation: DeviceLocation.Unrequested() }
})
