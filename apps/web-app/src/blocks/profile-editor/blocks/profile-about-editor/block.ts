import { Layer } from "effect"

import { CommandsLayer } from "./command"
import { ProfileAboutEditorDefinition } from "./definition"
import { init } from "./init"
import { subscriptions } from "./subscription"
import { update } from "./update"
import { view } from "./view"

export const ProfileAboutEditor = ProfileAboutEditorDefinition.make({
  init,
  update,
  view,
  subscriptions,
})

export const layer = Layer.mergeAll(CommandsLayer)

export { ProfileAboutEditorDefinition } from "./definition"
