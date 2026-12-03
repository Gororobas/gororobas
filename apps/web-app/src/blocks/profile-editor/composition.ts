import type { Component } from "effect/ui"

import { ProfileEditorDefinition } from "./definition"

export const ProfileEditorComposition = ProfileEditorDefinition
export type ProfileEditorViewBuilder = Component.Helper<typeof ProfileEditorComposition>
