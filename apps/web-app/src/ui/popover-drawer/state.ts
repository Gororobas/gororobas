import { Schema } from "effect"

import { OpenSurface } from "./popover-drawer"

export const OpenOverlay = Schema.NullOr(Schema.Struct({ id: Schema.String, surface: OpenSurface }))
export type OpenOverlay = typeof OpenOverlay.Type

export const surfaceFor = (overlay: OpenOverlay, id: string): OpenSurface =>
  overlay?.id === id ? overlay.surface : null
