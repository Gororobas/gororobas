import { Schema } from "effect"

import { PowoTaxonId } from "../../common/external-identifiers.js"
import { HttpUrl, NonEmptyTrimmedString } from "../../common/primitives.js"

/**
 * Kew Plants of the World Online (POWO) normalized taxon record.
 * Sourced from Kew's open JSON API (`/api/2/taxon/{fqId}`, which nests `distribution` and
 * `classification`) and licensed under CC-BY 3.0 (Royal Botanic Gardens, Kew).
 */

const PowoTaxonRef = Schema.Struct({
  fqId: PowoTaxonId,
  name: NonEmptyTrimmedString,
  authors: Schema.NullOr(NonEmptyTrimmedString),
  rank: Schema.NullOr(NonEmptyTrimmedString),
  taxonomicStatus: Schema.NullOr(NonEmptyTrimmedString),
})

const PowoDistributionArea = Schema.Struct({
  name: NonEmptyTrimmedString,
  tdwgCode: NonEmptyTrimmedString,
  tdwgLevel: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 })),
  establishment: Schema.Literals(["NATIVE", "INTRODUCED", "EXTINCT", "DOUBTFUL"]),
})

const PowoImage = Schema.Struct({
  thumbnail: HttpUrl,
  fullsize: HttpUrl,
  caption: Schema.NullOr(NonEmptyTrimmedString),
  license: Schema.NullOr(NonEmptyTrimmedString),
})

const PowoDescription = Schema.Struct({
  characteristic: NonEmptyTrimmedString,
  text: NonEmptyTrimmedString,
  source: Schema.NullOr(NonEmptyTrimmedString),
})

export const PowoTaxon = Schema.Struct({
  fqId: PowoTaxonId,
  name: NonEmptyTrimmedString,
  authors: Schema.NullOr(NonEmptyTrimmedString),
  rank: NonEmptyTrimmedString,
  taxonomicStatus: NonEmptyTrimmedString,
  kingdom: Schema.NullOr(NonEmptyTrimmedString),
  phylum: Schema.NullOr(NonEmptyTrimmedString),
  family: Schema.NullOr(NonEmptyTrimmedString),
  genus: Schema.NullOr(NonEmptyTrimmedString),
  species: Schema.NullOr(NonEmptyTrimmedString),
  accepted: Schema.NullOr(PowoTaxonRef),
  basionym: Schema.NullOr(PowoTaxonRef),
  namePublishedIn: Schema.NullOr(NonEmptyTrimmedString),
  namePublishedInYear: Schema.NullOr(Schema.Int),
  bibliographicCitation: Schema.NullOr(NonEmptyTrimmedString),
  /** Raunkiær / Kew lifeform string (e.g., "tree", "shrub", "climbing perennial", "epiphyte"). */
  lifeform: Schema.NullOr(NonEmptyTrimmedString),
  /** Broad climate description (e.g., "wet tropical", "seasonally dry tropical", "temperate"). */
  climate: Schema.NullOr(NonEmptyTrimmedString),
  distributions: Schema.Array(PowoDistributionArea),
  synonyms: Schema.Array(PowoTaxonRef),
  descriptions: Schema.Array(PowoDescription),
  images: Schema.Array(PowoImage),
  url: HttpUrl,
})

export type PowoTaxon = typeof PowoTaxon.Type
