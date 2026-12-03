import { Option } from "effect"
import { AsyncResult } from "effect/reactivity"

import { ProfileAboutEditorComposition } from "./composition"
import { HandleCheck, SaveStatus } from "./model"

export const init = ProfileAboutEditorComposition.init((_$) => {
  return {
    profile: AsyncResult.initial(true),
    reloadCount: 0,
    form: { name: "", handle: "", bio: "", maybePhotoId: Option.none() },
    handleCheck: HandleCheck.Unchanged(),
    photoUpload: "Idle",
    save: SaveStatus.Idle(),
  }
})
