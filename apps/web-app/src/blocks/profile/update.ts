import type { SupportedLanguage } from "@gororobas/domain/common/enums"
import { PROFILE_COLLECTION_PAGE_SIZE } from "@gororobas/domain/profiles/profile-page"
import { Match, Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiStruct } from "effect/ui"

import type { ClientFailure } from "../../lib/client-failure"
import { isRefreshing } from "../../lib/load-result"
import {
  LoadBookmarks,
  LoadContributions,
  LoadPhotos,
  LoadPublications,
  PUBLICATIONS_PAGE_SIZE,
} from "./command"
import { ProfileComposition } from "./composition"
import { type Model } from "./model"

type Paged<Item> = Readonly<{
  items: ReadonlyArray<Item>
  loadedPageCount: number
  hasMore: boolean
}>

type PagedAsyncData<Item> = AsyncResult.AsyncResult<Paged<Item>, ClientFailure>

/** The first page replaces what was loaded, as its filters changed; later pages append. */
const withPage = <Item>(
  current: PagedAsyncData<Item>,
  {
    items,
    currentPage,
    pageSize,
  }: Readonly<{ items: ReadonlyArray<Item>; currentPage: number; pageSize: number }>,
): Paged<Item> => ({
  items:
    currentPage === 0
      ? items
      : [
          ...Option.match(AsyncResult.value(current), {
            onNone: () => [],
            onSome: (data) => data.items,
          }),
          ...items,
        ],
  loadedPageCount: currentPage + 1,
  hasMore: items.length >= pageSize,
})

/** A later page's failure keeps what had loaded, so the reader can scroll back to retry. */
const withFailure = <Item>(
  current: PagedAsyncData<Item>,
  error: ClientFailure,
): PagedAsyncData<Item> =>
  Option.match(AsyncResult.value(current), {
    onNone: () => AsyncResult.fail(error),
    onSome: (data) =>
      AsyncResult.fail(error, { previousSuccess: Option.some(AsyncResult.success(data)) }),
  })

/** The page after the loaded ones, unless it's loading already or there's none. */
const nextPage = <Item>(asyncData: PagedAsyncData<Item>): Option.Option<Paged<Item>> =>
  Option.filter(AsyncResult.value(asyncData), (data) => data.hasMore && !isRefreshing(asyncData))

const ownerProfileId = (model: Model) =>
  Option.map(AsyncResult.value(model.pageAsyncData), (page) => page.id)

const loadPublications = (
  model: Model,
  { language, currentPage }: { readonly language: SupportedLanguage; readonly currentPage: number },
) =>
  Option.map(ownerProfileId(model), (profileId) =>
    LoadPublications.make({
      ownerProfileId: profileId,
      language,
      maybeKind: model.maybePublicationKindFilter,
      currentPage,
    }),
  )

const loadBookmarks = (
  model: Model,
  { language, currentPage }: { readonly language: SupportedLanguage; readonly currentPage: number },
) =>
  LoadBookmarks.make({
    handle: model.handle,
    language,
    maybeKind: model.maybeBookmarkKindFilter,
    maybeState: model.maybeBookmarkStateFilter,
    currentPage,
  })

export const update = ProfileComposition.update({
  ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
  SucceededLoadPage: ($, { page }) =>
    $.evolve({
      pageAsyncData: AsyncResult.success(page),
      bookmarksAsyncData: AsyncResult.initial(page.areBookmarksVisible),
    }).run(
      LoadPublications.make({
        ownerProfileId: page.id,
        language: $.props.language,
        maybeKind: $.model.maybePublicationKindFilter,
        currentPage: 0,
      }),
      ...(page.areBookmarksVisible
        ? [loadBookmarks($.model, { language: $.props.language, currentPage: 0 })]
        : []),
    ),
  FailedLoadPage: ($, message) => {
    const { error } = message

    return $.evolve({
      pageAsyncData: () => AsyncResult.fail(error),
      publicationsAsyncData: () => AsyncResult.initial(),
      bookmarksAsyncData: () => AsyncResult.initial(),
    })
  },
  SucceededLoadPublications: ($, message) => {
    const { publications, currentPage } = message

    return $.evolve({
      publicationsAsyncData: (current) =>
        AsyncResult.success(
          withPage(current, {
            items: publications,
            currentPage,
            pageSize: PUBLICATIONS_PAGE_SIZE,
          }),
        ),
    })
  },
  FailedLoadPublications: ($, message) => {
    const { error } = message
    return $.evolve({
      publicationsAsyncData: (current) => withFailure(current, error),
    })
  },
  SucceededLoadPhotos: ($, { photos, currentPage }) =>
    $.evolve({
      photosAsyncData: (current) =>
        AsyncResult.success(
          withPage(current, {
            items: photos,
            currentPage,
            pageSize: PROFILE_COLLECTION_PAGE_SIZE,
          }),
        ),
    }),
  FailedLoadPhotos: ($, message) => {
    const { error } = message
    return $.evolve({
      photosAsyncData: (current) => withFailure(current, error),
    })
  },
  SucceededLoadContributions: ($, message) => {
    const { contributions, currentPage } = message

    return $.evolve({
      contributionsAsyncData: (current) =>
        AsyncResult.success(
          withPage(current, {
            items: contributions,
            currentPage,
            pageSize: PROFILE_COLLECTION_PAGE_SIZE,
          }),
        ),
    })
  },
  FailedLoadContributions: ($, message) => {
    const { error } = message
    return $.evolve({
      contributionsAsyncData: (current) => withFailure(current, error),
    })
  },
  SucceededLoadBookmarks: ($, message) => {
    const { bookmarks, currentPage } = message

    return $.evolve({
      bookmarksAsyncData: (current) =>
        AsyncResult.success(
          withPage(current, {
            items: bookmarks,
            currentPage,
            pageSize: PROFILE_COLLECTION_PAGE_SIZE,
          }),
        ),
    })
  },
  FailedLoadBookmarks: ($, message) => {
    const { error } = message
    return $.evolve({
      bookmarksAsyncData: (current) => withFailure(current, error),
    })
  },
  ReachedCollectionEnd: ($, { collection }) => {
    const {
      model,
      props: { language },
    } = $

    return Match.value(collection).pipe(
      Match.when("Publications", () =>
        Option.match(nextPage(model.publicationsAsyncData), {
          onNone: () => model,
          onSome: (data) =>
            $.evolve({ publicationsAsyncData: AsyncResult.success(data, { waiting: true }) }).run(
              ...Option.toArray(
                loadPublications(model, { language, currentPage: data.loadedPageCount }),
              ),
            ),
        }),
      ),
      Match.when("Photos", () =>
        Option.match(nextPage(model.photosAsyncData), {
          onNone: () => model,
          onSome: (data) =>
            $.evolve({ photosAsyncData: AsyncResult.success(data, { waiting: true }) }).run(
              LoadPhotos.make({ handle: model.handle, currentPage: data.loadedPageCount }),
            ),
        }),
      ),
      Match.when("Contributions", () =>
        Option.match(nextPage(model.contributionsAsyncData), {
          onNone: () => model,
          onSome: (data) =>
            $.evolve({ contributionsAsyncData: AsyncResult.success(data, { waiting: true }) }).run(
              LoadContributions.make({
                handle: model.handle,
                language,
                currentPage: data.loadedPageCount,
              }),
            ),
        }),
      ),
      Match.when("Bookmarks", () =>
        Option.match(nextPage(model.bookmarksAsyncData), {
          onNone: () => model,
          onSome: (data) =>
            $.evolve({ bookmarksAsyncData: AsyncResult.success(data, { waiting: true }) }).run(
              loadBookmarks(model, { language, currentPage: data.loadedPageCount }),
            ),
        }),
      ),
      Match.exhaustive,
    )
  },
  ClickedPublicationKindFilter: ($, { maybeKind }) => {
    const model = UiStruct.evolve($.model, {
      maybePublicationKindFilter: maybeKind,
      publicationsAsyncData: AsyncResult.initial(true),
    })
    return $.set(model).run(
      ...Option.toArray(loadPublications(model, { language: $.props.language, currentPage: 0 })),
    )
  },
  ClickedBookmarkStateFilter: ($, { maybeState }) => {
    const model = UiStruct.evolve($.model, {
      maybeBookmarkStateFilter: maybeState,
      bookmarksAsyncData: AsyncResult.initial(true),
    })
    return $.set(model).run(loadBookmarks(model, { language: $.props.language, currentPage: 0 }))
  },
  ClickedBookmarkKindFilter: ($, { maybeKind }) => {
    const model = UiStruct.evolve($.model, {
      maybeBookmarkKindFilter: maybeKind,
      bookmarksAsyncData: AsyncResult.initial(true),
    })
    return $.set(model).run(loadBookmarks(model, { language: $.props.language, currentPage: 0 }))
  },
  ChangedPhotoColumnCount: ($, message) => {
    const { columnCount } = message
    return $.evolve({
      photoColumnCount: () => columnCount,
    })
  },
})
