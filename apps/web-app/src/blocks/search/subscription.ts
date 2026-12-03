import { Schema } from "effect"
import { Duration, Effect, Option, Stream } from "effect"
import { Subscription } from "effect/ui"

import { GororobasApiClient } from "../../api-client"
import { AnsweredSearch, SearchQuery } from "../../app/search-query"
import { SearchScope } from "../../app/search-query"
import { streamViewerBookmarks } from "../../lib/viewer-bookmarks"
import { previewCapacity } from "../../ui/styles/result-grid"
import { SearchDefinition } from "./definition"
import {
  isResultTypeShown,
  profileSearchParams,
  publicationSearchParams,
  wikiSearchParams,
} from "./filters"
import { Message } from "./message"
import { publicationsShownAt } from "./preview"

/** Lets fast typing settle before searching. Each new query interrupts the previous search. */
const TYPING_SETTLE_TIME = Duration.millis(200)

/** How many posts a posts search loads; the overview loads as many as its widest preview. */
export const PUBLICATIONS_SEARCH_PAGE_SIZE = 30

export const subscriptions = SearchDefinition.subscriptions(
  ({ model, props: { query, language } }) => [
    Subscription.make(
      "CurrentSearch",
      [Schema.encodeSync(Schema.fromJsonString(SearchQuery))(query), language],
      () => Stream.make(Message.InformedOfQueryChange({ search: { query, language } })),
    ),
    (() => {
      const dependencies = { maybeAnsweredSearch: model.maybeAnsweredSearch }

      return Subscription.make(
        "SearchContent",
        [
          Schema.encodeSync(Schema.fromJsonString(Schema.Option(AnsweredSearch)))(
            dependencies.maybeAnsweredSearch,
          ),
        ],
        () =>
          Stream.unwrap(
            Effect.gen(function* () {
              const api = yield* GororobasApiClient
              const { maybeAnsweredSearch } = dependencies

              return Option.match(maybeAnsweredSearch, {
                onNone: () => Stream.empty,
                onSome: ({ query, language }) => {
                  const wiki = api.wiki
                    .searchWikiArticles({ query: wikiSearchParams({ query, language }) })
                    .pipe(
                      Effect.match({
                        onFailure: (error) => Message.FailedSearchWiki({ error: { cause: error } }),
                        onSuccess: (articles) => Message.SucceededSearchWiki({ articles }),
                      }),
                    )

                  const publications = api.publications
                    .searchPublications({
                      query: publicationSearchParams({
                        query,
                        language,
                        // One past the preview, so the overview knows whether there's more to see.
                        pageSize: SearchScope.guards.Everything(query.scope)
                          ? previewCapacity(publicationsShownAt) + 1
                          : PUBLICATIONS_SEARCH_PAGE_SIZE,
                      }),
                    })
                    .pipe(
                      Effect.match({
                        onFailure: (error) =>
                          Message.FailedSearchPublications({ error: { cause: error } }),
                        onSuccess: (publications) =>
                          Message.SucceededSearchPublications({ publications }),
                      }),
                    )

                  const profiles = api.profiles
                    .searchProfiles({ query: profileSearchParams(query) })
                    .pipe(
                      Effect.match({
                        onFailure: (error) =>
                          Message.FailedSearchProfiles({ error: { cause: error } }),
                        onSuccess: (profiles) => Message.SucceededSearchProfiles({ profiles }),
                      }),
                    )

                  const searches: ReadonlyArray<
                    Stream.Stream<
                      Effect.Success<typeof wiki | typeof publications | typeof profiles>
                    >
                  > = [
                    ...(isResultTypeShown(query, "wiki") ? [Stream.fromEffect(wiki)] : []),
                    ...(isResultTypeShown(query, "publications")
                      ? [Stream.fromEffect(publications)]
                      : []),
                    ...(isResultTypeShown(query, "people") ? [Stream.fromEffect(profiles)] : []),
                  ]

                  return Stream.fromEffect(Effect.sleep(TYPING_SETTLE_TIME)).pipe(
                    Stream.flatMap(() => Stream.mergeAll(searches, { concurrency: "unbounded" })),
                  )
                },
              })
            }),
          ),
      )
    })(),
    Subscription.make(
      "WatchViewerBookmarks",
      streamViewerBookmarks.pipe(
        Stream.map((bookmarks) => Message.UpdatedViewerBookmarks({ bookmarks })),
        Stream.catchCause(() => Stream.empty),
      ),
    ),
  ],
)
