import { HashMap, Option } from "effect"
import { AsyncResult } from "effect/reactivity"

import { PhotoGallery } from "../../ui/photo-gallery"
import {
  LoadBookmarkers,
  LoadChildPlaces,
  LoadContributors,
  LoadCultivars,
  LoadPage,
  LoadRelated,
} from "./command"
import { WikiArticleComposition } from "./composition"
import { BookmarkSaving } from "./model"

export const init = WikiArticleComposition.init(($) => {
  const { lookup, language } = $.props

  return $.set({
    overlay: null,
    lookup,
    pageAsyncData: AsyncResult.initial(true),
    relatedAsyncData: AsyncResult.initial(true),
    bookmarkersAsyncData: AsyncResult.initial(true),
    contributorsAsyncData: AsyncResult.initial(true),
    cultivarsAsyncData:
      lookup.kind === "PLANT" ? AsyncResult.initial(true) : AsyncResult.success([]),
    childPlacesAsyncData:
      lookup.kind === "PLACE"
        ? AsyncResult.initial(true)
        : AsyncResult.success({ places: [], totalCount: 0 }),
    publicationsAsyncData: AsyncResult.initial(true),
    viewerBookmarks: HashMap.empty(),
    bookmarkSaving: BookmarkSaving.Idle(),
    maybeBookmarkerFilter: Option.none(),
    maybeRelatedKindFilter: Option.none(),
    maybePhotoCategoryFilter: Option.none(),
    maybePublicationKindFilter: Option.none(),
    photoColumnCount: PhotoGallery.initialColumnCount,
  }).run(
    LoadPage.make({ lookup, language }),
    LoadRelated.make({ lookup, language }),
    LoadBookmarkers.make({ lookup }),
    LoadContributors.make({ lookup }),
    ...(lookup.kind === "PLANT" ? [LoadCultivars.make({ lookup, language })] : []),
    ...(lookup.kind === "PLACE"
      ? [LoadChildPlaces.make({ lookup, language, currentPage: 0 })]
      : []),
  )
})
