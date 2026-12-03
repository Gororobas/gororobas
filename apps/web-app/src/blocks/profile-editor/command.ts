import { Effect } from "effect"
import { Command } from "effect/ui"

import { readDeviceLocation } from "../../lib/device-location"
import { Message } from "./message"

/** Asks the browser where the device is, which may prompt the person for permission. */
export class LocateDevice extends Command.Service<LocateDevice>()("profile-editor/LocateDevice", {
  success: Message.cases.CompletedLocateDevice,
}) {
  static readonly layer = this.toLayer(() =>
    readDeviceLocation.pipe(
      Effect.map((deviceLocation) => Message.CompletedLocateDevice({ deviceLocation })),
    ),
  )
}
