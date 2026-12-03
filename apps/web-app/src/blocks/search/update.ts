import { Array as EffectArray, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiStruct } from "effect/ui"

import { AnsweredSearch, type SearchQuery, type SearchType } from "../../app/search-query"
import { scopeType } from "../../app/search-query"
import type { ClientFailure } from "../../lib/client-failure"
import { addRecentSearch } from "../../lib/recent-searches"
import { NavigateSearch, SaveRecentSearches } from "./command"
import { SearchComposition } from "./composition"
import { isResultTypeShown } from "./filters"
import { type Model } from "./model"

const isSameSearch = Schema.toEquivalence(AnsweredSearch)

/** Keeps showing earlier results while the new ones load. */
const pending = <A>(
  asyncData: AsyncResult.AsyncResult<A, ClientFailure>,
): AsyncResult.AsyncResult<A, ClientFailure> =>
  Option.match(AsyncResult.value(asyncData), {
    onNone: () => AsyncResult.initial(true),
    onSome: (data) => AsyncResult.success(data, { waiting: true }),
  })

const pendingIfShown = <A>({
  query,
  type,
  asyncData,
}: Readonly<{
  query: SearchQuery
  type: SearchType
  asyncData: AsyncResult.AsyncResult<A, ClientFailure>
}>): AsyncResult.AsyncResult<A, ClientFailure> =>
  isResultTypeShown(query, type) ? pending(asyncData) : AsyncResult.initial()

const remember = (model: Model, query: SearchQuery): Model["recentSearches"] =>
  Option.match(query.text, {
    onNone: () => model.recentSearches,
    onSome: (text) => addRecentSearch(model.recentSearches, { text, type: scopeType(query.scope) }),
  })

/** Records the query and saves the history, when the query adds to it. */
const rememberStep = (model: Model, query: SearchQuery) => {
  const recentSearches = remember(model, query)

  return recentSearches === model.recentSearches
    ? { model }
    : {
        model: UiStruct.evolve(model, { recentSearches: () => recentSearches }),
        commands: [SaveRecentSearches.make({ recentSearches })],
      }
}

export const update = SearchComposition.update({
  InformedOfQueryChange: ($, { search }) =>
    Option.exists($.model.maybeAnsweredSearch, (answered) => isSameSearch(answered, search))
      ? $.model
      : $.evolve({
          maybeAnsweredSearch: Option.some(search),
          wikiAsyncData: (asyncData) =>
            pendingIfShown({ query: search.query, type: "wiki", asyncData }),
          publicationsAsyncData: (asyncData) =>
            pendingIfShown({ query: search.query, type: "publications", asyncData }),
          profilesAsyncData: (asyncData) =>
            pendingIfShown({ query: search.query, type: "people", asyncData }),
        }),
  ChangedOpenFilter: ($, { id }) => $.evolve({ openFilter: id }),
  SubmittedSearch: ($, message) => {
    const model = $.model
    const { query } = message
    const { language } = $.props

    const next = (() => {
      const remembered = rememberStep(model, query)

      return {
        model: remembered.model,
        commands: [
          ...(remembered.commands ?? []),
          NavigateSearch.make({ language, query, navigation: "Replace" }),
        ],
      }
    })()

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ClickedRemoveRecentSearch: ($, message) => {
    const model = $.model
    const { index } = message

    const next = (() => {
      const recentSearches = EffectArray.remove(model.recentSearches, index)
      return {
        model: UiStruct.evolve(model, { recentSearches: () => recentSearches }),
        commands: [SaveRecentSearches.make({ recentSearches })],
      }
    })()

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  SucceededLoadRecentSearches: ($, message) => {
    const { recentSearches } = message
    return $.evolve({
      recentSearches: () => recentSearches,
    })
  },
  CompletedSaveRecentSearches: ($) => {
    return $.evolve({})
  },
  ChangedSearchQuery: ($, message) => {
    const model = $.model
    const { query, navigation } = message
    const { language } = $.props
    return $.set(model).run(NavigateSearch.make({ language, query, navigation }))
  },
  CompletedNavigateSearch: ($) => {
    return $.evolve({})
  },
  ClickedOpenFilters: ($) => $.evolve({ isFiltersDrawerOpen: true }),
  ClickedCloseFilters: ($) => $.evolve({ isFiltersDrawerOpen: false }),
  SucceededSearchWiki: ($, message) => {
    const { articles } = message
    return $.evolve({
      wikiAsyncData: () => AsyncResult.success(articles),
    })
  },
  FailedSearchWiki: ($, message) => {
    const { error } = message
    return $.evolve({
      wikiAsyncData: () => AsyncResult.fail(error),
    })
  },
  SucceededSearchPublications: ($, message) => {
    const { publications } = message
    return $.evolve({
      publicationsAsyncData: () => AsyncResult.success(publications),
    })
  },
  FailedSearchPublications: ($, message) => {
    const { error } = message
    return $.evolve({
      publicationsAsyncData: () => AsyncResult.fail(error),
    })
  },
  SucceededSearchProfiles: ($, message) => {
    const { profiles } = message
    return $.evolve({
      profilesAsyncData: () => AsyncResult.success(profiles),
    })
  },
  FailedSearchProfiles: ($, message) => {
    const { error } = message
    return $.evolve({
      profilesAsyncData: () => AsyncResult.fail(error),
    })
  },
  UpdatedViewerBookmarks: ($, message) => {
    const { bookmarks } = message
    return $.evolve({
      viewerBookmarks: () => bookmarks,
    })
  },
})
