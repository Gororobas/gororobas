import { HashMap, Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiStruct } from "effect/ui"

import { isRefreshing } from "../../lib/load-result"
import {
  CHILD_PLACES_PAGE_SIZE,
  LoadBookmarkers,
  LoadChildPlaces,
  LoadPublications,
  SaveBookmark,
} from "./command"
import { WikiArticleComposition } from "./composition"
import { BookmarkSaving } from "./model"

export const update = WikiArticleComposition.update({
  ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
  SucceededLoadPage: ($, { page }) =>
    $.evolve({
      pageAsyncData: AsyncResult.success(page),
    }).run(LoadPublications.make({ wikiArticleId: page.id, language: $.props.language })),
  FailedLoadPage: ($, message) => {
    const { error } = message
    return $.evolve({
      pageAsyncData: () => AsyncResult.fail(error),
      publicationsAsyncData: () => AsyncResult.initial(),
    })
  },
  SucceededLoadRelated: ($, message) => {
    const { articles } = message
    return $.evolve({
      relatedAsyncData: () => AsyncResult.success(articles),
    })
  },
  FailedLoadRelated: ($, message) => {
    const { error } = message
    return $.evolve({
      relatedAsyncData: () => AsyncResult.fail(error),
    })
  },
  SucceededLoadBookmarkers: ($, message) => {
    const { bookmarkers } = message
    return $.evolve({
      bookmarkersAsyncData: () => AsyncResult.success(bookmarkers),
    })
  },
  FailedLoadBookmarkers: ($, message) => {
    const { error } = message
    return $.evolve({
      bookmarkersAsyncData: () => AsyncResult.fail(error),
    })
  },
  SucceededLoadCultivars: ($, message) => {
    const { cultivars } = message
    return $.evolve({
      cultivarsAsyncData: () => AsyncResult.success(cultivars),
    })
  },
  FailedLoadCultivars: ($, message) => {
    const { error } = message
    return $.evolve({
      cultivarsAsyncData: () => AsyncResult.fail(error),
    })
  },
  SucceededLoadChildPlaces: ($, message) => {
    const { page } = message

    return $.evolve({
      childPlacesAsyncData: (current) =>
        AsyncResult.success(
          Option.match(AsyncResult.value(current), {
            onNone: () => page,
            onSome: (loaded) => ({ ...page, places: [...loaded.places, ...page.places] }),
          }),
        ),
    })
  },
  FailedLoadChildPlaces: ($, message) => {
    const { error } = message

    return $.evolve({
      childPlacesAsyncData: (current) =>
        Option.match(AsyncResult.value(current), {
          onNone: () => AsyncResult.fail(error),
          onSome: (data) =>
            AsyncResult.fail(error, { previousSuccess: Option.some(AsyncResult.success(data)) }),
        }),
    })
  },
  ClickedLoadMoreChildPlaces: ($) => {
    const model = $.model
    const { language } = $.props

    const next = Option.match(
      Option.filter(
        AsyncResult.value(model.childPlacesAsyncData),
        (loaded) =>
          !isRefreshing(model.childPlacesAsyncData) && loaded.places.length < loaded.totalCount,
      ),
      {
        onNone: () => ({ model }),
        onSome: (loaded) => ({
          model: UiStruct.evolve(model, {
            childPlacesAsyncData: () => AsyncResult.success(loaded, { waiting: true }),
          }),
          commands: [
            LoadChildPlaces.make({
              lookup: model.lookup,
              language,
              currentPage: Math.floor(loaded.places.length / CHILD_PLACES_PAGE_SIZE),
            }),
          ],
        }),
      },
    )

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  SucceededLoadContributors: ($, message) => {
    const { contributors } = message
    return $.evolve({
      contributorsAsyncData: () => AsyncResult.success(contributors),
    })
  },
  FailedLoadContributors: ($, message) => {
    const { error } = message
    return $.evolve({
      contributorsAsyncData: () => AsyncResult.fail(error),
    })
  },
  SucceededLoadPublications: ($, message) => {
    const { publications } = message
    return $.evolve({
      publicationsAsyncData: () => AsyncResult.success(publications),
    })
  },
  FailedLoadPublications: ($, message) => {
    const { error } = message
    return $.evolve({
      publicationsAsyncData: () => AsyncResult.fail(error),
    })
  },
  UpdatedViewerBookmarks: ($, message) => {
    const { bookmarks } = message
    return $.evolve({
      viewerBookmarks: () => bookmarks,
    })
  },
  // Choosing closes the popover or drawer that offered the choice.
  SelectedBookmarkState: ($, { maybeState }) =>
    BookmarkSaving.guards.Saving($.model.bookmarkSaving)
      ? $.model
      : $.evolve({ bookmarkSaving: BookmarkSaving.Saving(), overlay: null }).run(
          SaveBookmark.make({ lookup: $.model.lookup, maybeState }),
        ),
  SucceededSaveBookmark: ($, message) => {
    const model = $.model
    const { maybeState } = message

    return $.set(
      UiStruct.evolve(model, {
        bookmarkSaving: () => BookmarkSaving.Idle(),
        viewerBookmarks: (bookmarks) =>
          Option.match(AsyncResult.value(model.pageAsyncData), {
            onNone: () => bookmarks,
            onSome: (page) =>
              Option.match(maybeState, {
                onNone: () => HashMap.remove(bookmarks, page.id),
                onSome: (state) => HashMap.set(bookmarks, page.id, state),
              }),
          }),
      }),
    ).run(LoadBookmarkers.make({ lookup: model.lookup }))
  },
  FailedSaveBookmark: ($, message) => {
    const { error } = message
    return $.evolve({
      bookmarkSaving: () => BookmarkSaving.Failed({ error }),
    })
  },
  ClickedBookmarkerFilter: ($, message) => {
    const { maybeState } = message
    return $.evolve({
      maybeBookmarkerFilter: () => maybeState,
    })
  },
  ClickedRelatedKindFilter: ($, message) => {
    const { maybeKind } = message
    return $.evolve({
      maybeRelatedKindFilter: () => maybeKind,
    })
  },
  ClickedPhotoCategoryFilter: ($, message) => {
    const { maybeCategory } = message
    return $.evolve({
      maybePhotoCategoryFilter: () => maybeCategory,
    })
  },
  ClickedPublicationKindFilter: ($, message) => {
    const { maybeKind } = message
    return $.evolve({
      maybePublicationKindFilter: () => maybeKind,
    })
  },
  ChangedPhotoColumnCount: ($, message) => {
    const { columnCount } = message
    return $.evolve({
      photoColumnCount: () => columnCount,
    })
  },
})
