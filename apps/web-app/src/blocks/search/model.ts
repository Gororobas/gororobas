import { ProfileCardData } from "@gororobas/domain/profiles/domain"
import { ApiPublicationCardData } from "@gororobas/domain/publications/domain"
import { WikiArticleQueriedCardData } from "@gororobas/domain/wiki/domain"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { AnsweredSearch } from "../../app/search-query"
import { ClientFailure } from "../../lib/client-failure"
import { RecentSearches } from "../../lib/recent-searches"
import { ViewerBookmarks } from "../../lib/viewer-bookmarks"

export const WikiResults = AsyncResult.Schema({
  success: Schema.Array(WikiArticleQueriedCardData),
  error: ClientFailure,
})
export const PublicationResults = AsyncResult.Schema({
  success: Schema.Array(ApiPublicationCardData),
  error: ClientFailure,
})
export const ProfileResults = AsyncResult.Schema({
  success: Schema.Array(ProfileCardData),
  error: ClientFailure,
})

export const Model = Schema.Struct({
  /** The search the results answer. The URL holds the query being shown. */
  maybeAnsweredSearch: Schema.Option(AnsweredSearch),
  wikiAsyncData: WikiResults,
  publicationsAsyncData: PublicationResults,
  profilesAsyncData: ProfileResults,
  viewerBookmarks: ViewerBookmarks,
  recentSearches: RecentSearches,
  isFiltersDrawerOpen: Schema.Boolean,
  openFilter: Schema.NullOr(Schema.String),
})

export type Model = typeof Model.Type
