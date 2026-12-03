import { Option } from "effect"
import { AsyncResult } from "effect/reactivity"

import { PhotoGallery } from "../../ui/photo-gallery"
import { LoadContributions, LoadPage, LoadPhotos } from "./command"
import { ProfileComposition } from "./composition"

/**
 * Every collection's first page loads with the page, so the home tab can sample each of them.
 * Publications and saved articles wait for the page: they're found by the profile's ID, and
 * saved articles only load when the reader may see them.
 */
export const init = ProfileComposition.init(($) => {
  const { handle, language } = $.props

  return $.set({
    overlay: null,
    handle,
    pageAsyncData: AsyncResult.initial(true),
    publicationsAsyncData: AsyncResult.initial(true),
    photosAsyncData: AsyncResult.initial(true),
    contributionsAsyncData: AsyncResult.initial(true),
    bookmarksAsyncData: AsyncResult.initial(true),
    maybePublicationKindFilter: Option.none(),
    maybeBookmarkStateFilter: Option.none(),
    maybeBookmarkKindFilter: Option.none(),
    photoColumnCount: PhotoGallery.initialColumnCount,
  }).run(
    LoadPage.make({ handle }),
    LoadPhotos.make({ handle, currentPage: 0 }),
    LoadContributions.make({ handle, language, currentPage: 0 }),
  )
})
