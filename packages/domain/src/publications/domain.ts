/**
 * Publication domain entity and related types.
 */
import { Schema } from "effect"

import { ContentLanguage } from "../common/content-language.js"
import {
  ModerationStatus,
  SupportedLanguage,
  PublicationVisibility,
  TranslationSource,
} from "../common/enums.js"
import { MediaAssetId, PublicationId, ProfileId } from "../common/ids.js"
import {
  Handle,
  NonEmptyTrimmedString,
  PaginationOptions,
  TimestampColumn,
  TimestampedStruct,
} from "../common/primitives.js"
import { MediaAssetRow } from "../media-assets/domain.js"
import { HiddenProfile, ProfileCardData } from "../profiles/domain.js"
import { TiptapDocument } from "../rich-text/domain.js"

export const CorePublicationMetadata = Schema.Struct({
  handle: Handle,
  ownerProfileId: ProfileId,
  publishedAt: TimestampColumn,
  visibility: PublicationVisibility,
})

export type CorePublicationMetadata = typeof CorePublicationMetadata.Type

export const PublicationPageData = Schema.Struct({
  ...CorePublicationMetadata.fields,
  content: Schema.NullOr(Schema.fromJsonString(TiptapDocument)),
  id: PublicationId,
  language: Schema.NullOr(ContentLanguage),
  originalLanguage: Schema.NullOr(ContentLanguage),
  updatedAt: TimestampColumn,
})

export type PublicationPageData = typeof PublicationPageData.Type

export const PublicationSearchParams = Schema.Struct({
  text: Schema.optional(NonEmptyTrimmedString),
  ownerProfileId: Schema.optional(ProfileId),
  visibility: Schema.optional(PublicationVisibility),
  /** Preferred language for each card's content. */
  language: Schema.optional(SupportedLanguage),
  ...PaginationOptions.fields,
})

export const PublicationCardData = Schema.Struct({
  handle: Handle,
  id: PublicationId,
  /** Hidden when the reader can't see the owner's profile: no name, photo, location, nor ID. */
  owner: Schema.Union([ProfileCardData, HiddenProfile]),
  publishedAt: Schema.NullOr(TimestampColumn),
  visibility: PublicationVisibility,
  /** The translation that best matches the requested language. */
  content: TiptapDocument,
  language: ContentLanguage,
  originalLanguage: ContentLanguage,
  mediaAssets: Schema.Array(MediaAssetRow),
})

export type PublicationCardData = typeof PublicationCardData.Type

export const CreatePublicationData = Schema.Struct({
  handle: Schema.optional(Handle),
  mediaIds: Schema.optional(Schema.Array(MediaAssetId)),
  sourceLanguage: Schema.optional(ContentLanguage),
  content: TiptapDocument,
  visibility: PublicationVisibility,
})

export type CreatePublicationData = typeof CreatePublicationData.Type

export const PublicationRow = Schema.Struct({
  ...TimestampedStruct.fields,
  ...CorePublicationMetadata.fields,
  id: PublicationId,
})

export type PublicationRow = typeof PublicationRow.Type

export const ModeratedPublicationRow = Schema.Struct({
  ...PublicationRow.fields,
  moderationStatus: ModerationStatus,
})
export type ModeratedPublicationRow = typeof ModeratedPublicationRow.Type

export const PublicationTranslationRow = Schema.Struct({
  content: Schema.fromJsonString(TiptapDocument),
  contentPlainText: Schema.String,
  /** `contentPlainText`, folded with `toSearchableText` for full-text search. */
  searchableContent: Schema.String,
  language: ContentLanguage,
  originalLanguage: ContentLanguage,
  publicationId: PublicationId,
  translationSource: TranslationSource,
})

export type PublicationTranslationRow = typeof PublicationTranslationRow.Type
