import { Layer } from "effect"

import { CommandsLayer } from "./command"
import { WikiArticleDefinition } from "./definition"
import { init } from "./init"
import { subscriptions } from "./subscription"
import { update } from "./update"
import { view } from "./view/view"

export const WikiArticle = WikiArticleDefinition.make({
  init,
  update,
  view,
  subscriptions,
})

export const layer = Layer.mergeAll(CommandsLayer)

export { WikiArticleDefinition } from "./definition"
