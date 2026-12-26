/**
 * Profile domain entity.
 */
import { Schema, Struct } from "effect"

import { InformationVisibility, ProfileVisibility, WikiEntityKind } from "../common/enums.js"
import {
  ClaimId,
  MediaAssetId,
  PersonId,
  ProfileId,
  PublicationCommentId,
  PublicationId,
  WikiEntityId,
} from "../common/ids.js"
import { Handle, TimestampedStruct } from "../common/primitives.js"
import { toSearchableText } from "../common/utils/strings.js"
import { TiptapDocument } from "../rich-text/domain.js"
import { ProfileLocationCardData } from "./locations.js"

export const ProfileSearchParams = Schema.Struct({
  text: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty())),
})
export type ProfileSearchParams = typeof ProfileSearchParams.Type

/**
 * What profile search matches, stored in `profiles.searchable_text` whenever these fields change.
 * Only a public latest location is searchable: anyone can search profiles.
 */
export const profileSearchableText = (profile: {
  readonly name: string
  readonly handle: string
  readonly publicLocationText: string | null
}) => toSearchableText([profile.name, profile.handle, profile.publicLocationText ?? ""].join(" "))

export const ProfileCardData = Schema.Struct({
  id: ProfileId,
  handle: Handle,
  name: Schema.String,
  /** The profile's latest location, when the reader may see it. */
  location: Schema.NullOr(ProfileLocationCardData),
  photoId: Schema.NullOr(MediaAssetId),
})

export type ProfileCardData = typeof ProfileCardData.Type

/**
 * Stands in for a profile the reader may not see (`profilePolicies.canRead`), where content it
 * owns appears: people with community-only profiles can still publish publicly, without their name.
 */
export const HiddenProfile = Schema.TaggedStruct("HiddenProfile", {})
export type HiddenProfile = typeof HiddenProfile.Type

export const isHiddenProfile = (
  profile: ProfileCardData | HiddenProfile,
): profile is HiddenProfile => "_tag" in profile

const CoreProfileRow = Schema.Struct({
  ...TimestampedStruct.fields,
  bio: Schema.NullOr(Schema.fromJsonString(TiptapDocument)),
  handle: Handle,
  name: Schema.Trimmed.check(Schema.isNonEmpty()),
  photoId: Schema.NullOr(MediaAssetId),
  visibility: ProfileVisibility,
  /** Who sees the wiki entities the profile saved, and how it relates to them. */
  bookmarksVisibility: InformationVisibility,
})

export const ProfileRow = Schema.Struct({
  ...CoreProfileRow.fields,
  id: PersonId,
})
export type ProfileRow = typeof ProfileRow.Type

export const ProfileRowUpdate = CoreProfileRow.mapFields(
  Struct.omit(["createdAt", "updatedAt"]),
).mapFields(Struct.map(Schema.optional))

export type ProfileRowUpdate = typeof ProfileRowUpdate.Type

export const ProfilePageData = Schema.Struct({
  ...ProfileRow.fields,
  /** The profile's latest location, when the reader may see it. */
  location: Schema.NullOr(ProfileLocationCardData),
  /** Whether the reader may see what the profile saved; when not, its page doesn't mention it. */
  canViewBookmarks: Schema.Boolean,
  /** The kinds of article it saved, for filtering them; empty when the reader can't see them. */
  bookmarkedKinds: Schema.Array(WikiEntityKind),
})

export type ProfilePageData = typeof ProfilePageData.Type

/**
 * What deleting a profile removes, by ID. Deletion confirmations name exactly this, so nothing
 * created after someone reviewed it is deleted under their confirmation.
 */
export const ProfileContent = Schema.Struct({
  publicationIds: Schema.Array(PublicationId),
  /** Every claim it made, authored or inferred from its publications. */
  claimIds: Schema.Array(ClaimId),
  wikiEntityBookmarkIds: Schema.Array(WikiEntityId),
  publicationCommentIds: Schema.Array(PublicationCommentId),
  imageIds: Schema.Array(MediaAssetId),
})

export type ProfileContent = typeof ProfileContent.Type

export const ProfileContentCounts = Schema.Struct({
  publications: Schema.Finite,
  claims: Schema.Finite,
  wikiEntityBookmarks: Schema.Finite,
  publicationComments: Schema.Finite,
  images: Schema.Finite,
})

export type ProfileContentCounts = typeof ProfileContentCounts.Type

export const countProfileContent = (content: ProfileContent): ProfileContentCounts => ({
  publications: content.publicationIds.length,
  claims: content.claimIds.length,
  wikiEntityBookmarks: content.wikiEntityBookmarkIds.length,
  publicationComments: content.publicationCommentIds.length,
  images: content.imageIds.length,
})
