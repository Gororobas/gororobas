import type { Component } from "effect/ui"

import { ProfileDefinition } from "./definition"

export const photoCreditId = (mediaAssetId: string) => `profile-photo-credit-${mediaAssetId}`

/** One per photo shown, created as each page of photos loads. */

export const ProfileComposition = ProfileDefinition
export type ProfileViewBuilder = Component.Helper<typeof ProfileComposition>
