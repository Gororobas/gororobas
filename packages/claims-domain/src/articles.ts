import { Schema } from "effect"

import { MediaAssetId, ProfileId, WikiEntityId } from "./ids.js"
import { ArticleKind, NonEmptyTrimmedString, UtcTimestamp } from "./primitives.js"

export const ArticleRegistryEntry = Schema.Struct({
  articleId: WikiEntityId,
  kind: ArticleKind,
  legacyHandle: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  createdAt: UtcTimestamp,
})

export type ArticleRegistryEntry = typeof ArticleRegistryEntry.Type

export const ProfileRecord = Schema.Struct({
  profileId: ProfileId,
  handle: NonEmptyTrimmedString,
  name: NonEmptyTrimmedString,
  bio: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  location: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  photoAssetId: Schema.OptionFromNullOr(MediaAssetId),
})

export type ProfileRecord = typeof ProfileRecord.Type

export const AuthSessionSummary = Schema.Struct({
  currentProfile: Schema.OptionFromNullOr(ProfileRecord),
  availablePersonas: Schema.Array(ProfileRecord),
})

export type AuthSessionSummary = typeof AuthSessionSummary.Type
