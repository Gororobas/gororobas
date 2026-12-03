import { RestoreSession } from "./command"
import { AuthenticationComposition } from "./composition"
import { Stage } from "./model"

export const init = AuthenticationComposition.init(($) => {
  return $.set({ stage: Stage.Restoring() }).run(RestoreSession.make())
})
