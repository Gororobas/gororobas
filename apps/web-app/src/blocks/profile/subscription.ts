import { Stream } from "effect"
import { Subscription } from "effect/ui"

import { PhotoGallery } from "../../ui/photo-gallery"
import { ProfileDefinition } from "./definition"
import { Message } from "./message"

export const subscriptions = ProfileDefinition.subscriptions(() => [
  Subscription.make(
    "WatchProfilePhotoColumnCount",
    PhotoGallery.streamColumnCount.pipe(
      Stream.map((columnCount) => Message.ChangedPhotoColumnCount({ columnCount })),
    ),
  ),
])
