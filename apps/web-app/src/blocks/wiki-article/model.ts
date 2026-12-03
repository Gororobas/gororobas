import { BookmarkState, PublicationKind } from "@gororobas/domain/common/enums"
import { ApiPublicationCardData } from "@gororobas/domain/publications/domain"
import {
  ExternalDataProvider,
  RelatedWikiArticle,
  WikiArticleBookmarker,
  WikiArticleContributor,
  WikiArticleKind,
  WikiArticleLookup,
  WikiArticleQueriedCardData,
  WikiArticleQueriedPageData,
  WikiChildPlacesPage,
} from "@gororobas/domain/wiki/domain"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiSchema } from "effect/ui"

import { ClientFailure } from "../../lib/client-failure"
import { ViewerBookmarks } from "../../lib/viewer-bookmarks"
import { OpenOverlay } from "../../ui/popover-drawer/state"

export const PageResult = AsyncResult.Schema({
  success: WikiArticleQueriedPageData,
  error: ClientFailure,
})
export const RelatedResults = AsyncResult.Schema({
  success: Schema.Array(RelatedWikiArticle),
  error: ClientFailure,
})
export const BookmarkerResults = AsyncResult.Schema({
  success: Schema.Array(WikiArticleBookmarker),
  error: ClientFailure,
})
export const ContributorResults = AsyncResult.Schema({
  success: Schema.Array(WikiArticleContributor),
  error: ClientFailure,
})
export const CultivarResults = AsyncResult.Schema({
  success: Schema.Array(WikiArticleQueriedCardData),
  error: ClientFailure,
})
/** The places inside a place, as many pages of them as the reader asked for. */
export const ChildPlaceResults = AsyncResult.Schema({
  success: WikiChildPlacesPage,
  error: ClientFailure,
})
export const PublicationResults = AsyncResult.Schema({
  success: Schema.Array(ApiPublicationCardData),
  error: ClientFailure,
})

/** Sections showing provider data, each crediting its provider. */
export const AttributedSection = Schema.Literals(["Editions"])
export type AttributedSection = typeof AttributedSection.Type

export const attributedSectionProviders: Readonly<
  Record<AttributedSection, typeof ExternalDataProvider.Type>
> = {
  Editions: "GOOGLE_BOOKS",
}

export const BookmarkSaving = UiSchema.TaggedEnum({
  Idle: {},
  Saving: {},
  Failed: { error: Schema.String },
})

export const Model = Schema.Struct({
  overlay: OpenOverlay,
  lookup: WikiArticleLookup,
  pageAsyncData: PageResult,
  relatedAsyncData: RelatedResults,
  bookmarkersAsyncData: BookmarkerResults,
  contributorsAsyncData: ContributorResults,
  /** Plants only; other kinds start with none. */
  cultivarsAsyncData: CultivarResults,
  /** Places only; other kinds start with none. */
  childPlacesAsyncData: ChildPlaceResults,
  publicationsAsyncData: PublicationResults,
  /** Credits for each section of provider data, then for each photo once the page has loaded. */
  viewerBookmarks: ViewerBookmarks,
  bookmarkSaving: BookmarkSaving,
  maybeBookmarkerFilter: Schema.Option(BookmarkState),
  maybeRelatedKindFilter: Schema.Option(WikiArticleKind),
  maybePhotoCategoryFilter: Schema.Option(Schema.String),
  maybePublicationKindFilter: Schema.Option(PublicationKind),
  /** The photo gallery lays photos out in JavaScript, so it follows the viewport's width. */
  photoColumnCount: Schema.Int,
})

export type Model = typeof Model.Type
