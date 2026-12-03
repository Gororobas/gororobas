import type { Component } from "effect/ui"

import { ProfileSettingsEditorDefinition } from "./definition"

export const ProfileSettingsEditorComposition = ProfileSettingsEditorDefinition
export type ProfileSettingsEditorViewBuilder = Component.Helper<
  typeof ProfileSettingsEditorComposition
>
