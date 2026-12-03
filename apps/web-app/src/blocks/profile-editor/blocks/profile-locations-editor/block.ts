import { Layer } from "effect"

import { CommandsLayer } from "./command"
import { ProfileLocationsEditorDefinition } from "./definition"
import { init } from "./init"
import { subscriptions } from "./subscription"
import { update } from "./update"
import { view } from "./view"

export const ProfileLocationsEditor = ProfileLocationsEditorDefinition.make({
  init,
  update,
  view,
  subscriptions,
})

export const layer = Layer.mergeAll(CommandsLayer)

export { ProfileLocationsEditorDefinition } from "./definition"
