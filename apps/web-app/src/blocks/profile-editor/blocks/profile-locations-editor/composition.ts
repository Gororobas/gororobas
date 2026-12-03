import type { Component } from "effect/ui"

import { ProfileLocationsEditorDefinition } from "./definition"
import type { FormMode } from "./model"

export const PLACE_COMBOBOX_ID = "profile-locations-editor-place"
export const FREE_TEXT_INPUT_ID = "profile-locations-editor-free-text"

export const CONFIRM_DELETE_BUTTON_ID = "profile-locations-editor-confirm-delete"

export const entryMenuButtonId = (id: string) => `profile-locations-editor-menu-button-${id}`

/** The field that names the place, where focus goes when the form opens or changes mode. */
export const placeFieldId = (mode: FormMode) =>
  mode === "Place" ? PLACE_COMBOBOX_ID : FREE_TEXT_INPUT_ID

export const ProfileLocationsEditorComposition = ProfileLocationsEditorDefinition
export type ProfileLocationsEditorViewBuilder = Component.Helper<
  typeof ProfileLocationsEditorComposition
>
