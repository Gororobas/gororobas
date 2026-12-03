import { Layer } from "effect"

import { ProfileAboutEditor, ProfileLocationsEditor, ProfileSettingsEditor } from "./blocks"
import { LocateDevice } from "./command"
import { ProfileEditorDefinition } from "./definition"
import { init } from "./init"
import { update } from "./update"
import { view } from "./view"

export const ProfileEditor = ProfileEditorDefinition.make({
  init,
  update,
  view,
})

export const layer = Layer.mergeAll(
  LocateDevice.layer,
  ProfileAboutEditor.layer,
  ProfileLocationsEditor.layer,
  ProfileSettingsEditor.layer,
)

export { ProfileEditorDefinition } from "./definition"
