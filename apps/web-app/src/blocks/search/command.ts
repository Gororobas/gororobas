import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Effect, Layer, Match } from "effect"
import { Command, Router } from "effect/ui"

import { searchUrl } from "../../app/route"
import { SearchQuery } from "../../app/search-query"
import { RecentSearches, RecentSearchesStore } from "../../lib/recent-searches"
import { Message, Navigation } from "./message"

export class NavigateSearch extends Command.Service<NavigateSearch>()("search/NavigateSearch", {
  args: { language: SupportedLanguage, query: SearchQuery, navigation: Navigation },
  success: Message.cases.CompletedNavigateSearch,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const router = yield* Router.Router

      return ({ language, query, navigation }) =>
        Match.value(navigation).pipe(
          Match.when("Replace", () =>
            router.navigate(searchUrl(language, query), { replace: true }),
          ),
          Match.when("Push", () => router.navigate(searchUrl(language, query))),
          Match.exhaustive,
          Effect.as(Message.CompletedNavigateSearch()),
        )
    }),
  )
}

export class LoadRecentSearches extends Command.Service<LoadRecentSearches>()(
  "search/LoadRecentSearches",
  {
    success: Message.cases.SucceededLoadRecentSearches,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* RecentSearchesStore
      return () =>
        store.read.pipe(
          Effect.map((recentSearches) => Message.SucceededLoadRecentSearches({ recentSearches })),
        )
    }),
  )
}

export class SaveRecentSearches extends Command.Service<SaveRecentSearches>()(
  "search/SaveRecentSearches",
  {
    args: { recentSearches: RecentSearches },
    success: Message.cases.CompletedSaveRecentSearches,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* RecentSearchesStore
      return ({ recentSearches }) =>
        store.write(recentSearches).pipe(Effect.as(Message.CompletedSaveRecentSearches()))
    }),
  )
}

export const CommandsLayer = Layer.mergeAll(
  NavigateSearch.layer,
  LoadRecentSearches.layer,
  SaveRecentSearches.layer,
)
