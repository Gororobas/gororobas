import type { Component } from "effect/ui"

import { popoverDrawer, type ViewInputs } from "../../ui/popover-drawer"
import { surfaceFor } from "../../ui/popover-drawer/state"
import { WikiArticleDefinition } from "./definition"
import { Message } from "./message"
import type { AttributedSection } from "./model"
import type { Model } from "./model"

export const WikiArticleComposition = WikiArticleDefinition
export type WikiArticleViewBuilder = Component.Helper<typeof WikiArticleComposition>
export const attributionId = (section: AttributedSection) => `wiki-article-attribution-${section}`

/**
 * One per section of provider data, crediting where it came from. Photos get theirs once the page
 * has loaded, as its photos are only known then.
 */

export const articleOverlay = (
  h: WikiArticleViewBuilder,
  {
    model,
    id,
    config,
  }: {
    readonly model: Model
    readonly id: string
    readonly config: ViewInputs<typeof Message.Type>
  },
) =>
  popoverDrawer(h, {
    ...config,
    id,
    open: surfaceFor(model.overlay, id),
    onOpenChange: (surface) =>
      Message.ChangedOverlay({ overlay: surface === null ? null : { id, surface } }),
  })
