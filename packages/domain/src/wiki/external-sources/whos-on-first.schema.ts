import { Schema } from "effect"

import { SupportedLanguage } from "../../common/enums.js"
import { GeoNamesId, WhosOnFirstId, WikidataId } from "../../common/external-identifiers.js"
import { NonEmptyTrimmedString } from "../../common/primitives.js"
import { GazetteerPlaceKind } from "../../places/domain.js"

export const WhosOnFirstName = Schema.Struct({
  /** `null` for aliases. */
  language: Schema.NullOr(SupportedLanguage),
  name: NonEmptyTrimmedString,
  /** Who's On First's preferred name in its language; the others are variants. */
  isPreferred: Schema.Boolean,
  /** A town within the place, which Who's On First has only as a point: searchable as the place. */
  isAlias: Schema.Boolean,
})

export type WhosOnFirstName = typeof WhosOnFirstName.Type

/** One place of the gazetteer, as the gazetteer stores it: what extractors read. */
export const WhosOnFirstPlace = Schema.Struct({
  id: WhosOnFirstId,
  placeKind: GazetteerPlaceKind,
  names: Schema.Array(WhosOnFirstName),
  /** Who's On First's concordances, which people don't need to confirm. */
  wikidataId: Schema.NullOr(WikidataId),
  geonamesId: Schema.NullOr(GeoNamesId),
  /** The places it's in, closest first: Villa de Leyva → [Boyacá, Colombia]. */
  ancestorIds: Schema.Array(WhosOnFirstId),
})

export type WhosOnFirstPlace = typeof WhosOnFirstPlace.Type
