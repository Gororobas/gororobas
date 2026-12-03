import type { Component } from "effect/ui"

import { AuthenticationDefinition } from "./definition"

export const AuthenticationComposition = AuthenticationDefinition
export type AuthenticationViewBuilder = Component.Helper<typeof AuthenticationComposition>
