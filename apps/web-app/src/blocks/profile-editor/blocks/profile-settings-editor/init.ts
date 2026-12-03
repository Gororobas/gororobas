import { AsyncResult } from "effect/reactivity"

import { ProfileSettingsEditorComposition } from "./composition"
import { AccountDeletion, SettingSave } from "./model"

export const init = ProfileSettingsEditorComposition.init((_$) => {
  return {
    profile: AsyncResult.initial(true),
    account: AsyncResult.initial(true),
    reloadCount: 0,
    save: SettingSave.Idle(),
    deletion: AccountDeletion.Idle(),
  }
})
