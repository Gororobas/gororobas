import { Schema } from "effect"

import { MediaAssetId, PublicationId, WikiEntityId } from "../common/ids.js"
import { TiptapDocument } from "../rich-text/domain.js"

export const PublicationMediaAssetRow = Schema.Struct({
  publicationId: PublicationId,
  mediaAssetId: MediaAssetId,
})

export const MediaAssetDescriptions = Schema.Struct({
  pt: Schema.optional(TiptapDocument),
  es: Schema.optional(TiptapDocument),
  en: Schema.optional(TiptapDocument),
})

export const WikiEntityMediaAssetRow = Schema.Struct({
  wikiEntityId: WikiEntityId,
  mediaAssetId: MediaAssetId,
})
export type WikiEntityMediaAssetRow = typeof WikiEntityMediaAssetRow.Type

export const WikiMediaSelection = Schema.Array(
  Schema.Struct({
    mediaAssetId: MediaAssetId,
    category: Schema.optional(Schema.NullOr(Schema.String)),
    descriptions: Schema.optional(MediaAssetDescriptions),
  }),
)

export type WikiMediaSelection = typeof WikiMediaSelection.Type
