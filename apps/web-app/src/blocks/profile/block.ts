import { CommandsLayer } from "./command"
import { ProfileDefinition } from "./definition"
import { init } from "./init"
import { subscriptions } from "./subscription"
import { update } from "./update"
import { view } from "./view/view"

export const Profile = ProfileDefinition.make({
  init,
  update,
  view,
  subscriptions,
})

export const layer = CommandsLayer

export { ProfileDefinition } from "./definition"
