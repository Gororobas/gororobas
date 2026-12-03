import { Stream } from "effect"
import { Subscription } from "effect/ui"

import { streamViewerBookmarks } from "../../lib/viewer-bookmarks"
import { PhotoGallery } from "../../ui/photo-gallery"
import { WikiArticleDefinition } from "./definition"
import { Message } from "./message"

export const subscriptions = WikiArticleDefinition.subscriptions(() => [
  Subscription.make(
    "WatchWikiArticleViewerBookmarks",
    streamViewerBookmarks.pipe(
      Stream.map((bookmarks) => Message.UpdatedViewerBookmarks({ bookmarks })),
      Stream.catchCause(() => Stream.empty),
    ),
  ),
  Subscription.make(
    "WatchPhotoColumnCount",
    PhotoGallery.streamColumnCount.pipe(
      Stream.map((columnCount) => Message.ChangedPhotoColumnCount({ columnCount })),
    ),
  ),
])
