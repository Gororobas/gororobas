import { Schema } from "effect"

import { SupportedLanguage } from "../common/enums.js"
import { PaginationOptions } from "../common/primitives.js"
import { CreditedMediaAssetRow } from "../media-assets/domain.js"

/**
 * How many items a page of a profile's collections holds. A shorter page is the last one, which
 * is how readers know there's no more to load.
 */
export const PROFILE_COLLECTION_PAGE_SIZE = 24

const currentPage = PaginationOptions.fields.currentPage

export const ProfilePhotosQuery = Schema.Struct({ currentPage })
export type ProfilePhotosQuery = typeof ProfilePhotosQuery.Type

/** Content on a profile's page is named in the reader's language where it has translations. */
export const ProfileCollectionQuery = Schema.Struct({ language: SupportedLanguage, currentPage })
export type ProfileCollectionQuery = typeof ProfileCollectionQuery.Type

/** Photos credited to the profile, as the person who took them, that the reader may see, newest first. */
export const ProfilePhotos = Schema.Array(CreditedMediaAssetRow)
