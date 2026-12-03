import { HashMap, Option } from "effect"
import { AsyncResult } from "effect/reactivity"

import { LoadRecentSearches } from "./command"
import { SearchComposition } from "./composition"

export const init = SearchComposition.init(($) => {
  return $.set({
    maybeAnsweredSearch: Option.none(),
    isFiltersDrawerOpen: false,
    openFilter: null,
    wikiAsyncData: AsyncResult.initial(),
    publicationsAsyncData: AsyncResult.initial(),
    profilesAsyncData: AsyncResult.initial(),
    viewerBookmarks: HashMap.empty(),
    recentSearches: [],
  }).run(LoadRecentSearches.make())
})
