import type { Component } from "effect/ui"

import { ProfileAboutEditorDefinition } from "./definition"

export const ProfileAboutEditorComposition = ProfileAboutEditorDefinition
export type ProfileAboutEditorViewBuilder = Component.Helper<typeof ProfileAboutEditorComposition>
