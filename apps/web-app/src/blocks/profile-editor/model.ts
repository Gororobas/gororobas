import { Schema } from "effect"

import { DeviceLocation } from "../../lib/device-location"

export const Model = Schema.Struct({
  /** Read only when the places section asks for it, to find the municipality they're in. */
  deviceLocation: DeviceLocation,
})

export type Model = typeof Model.Type
