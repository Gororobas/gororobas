import { Layer } from "effect"

import { CommandsLayer } from "./command"
import { ProfileSettingsEditorDefinition } from "./definition"
import { init } from "./init"
import { subscriptions } from "./subscription"
import { update } from "./update"
import { view } from "./view"

export const ProfileSettingsEditor = ProfileSettingsEditorDefinition.make({
  init,
  update,
  view,
  subscriptions,
})

export const layer = Layer.mergeAll(CommandsLayer)

export { ProfileSettingsEditorDefinition } from "./definition"
