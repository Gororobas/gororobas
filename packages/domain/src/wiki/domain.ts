import { Schema, SchemaAST } from "effect"
import { Struct } from "effect/Schema"

import { SupportedLanguage, WikiEntityKind } from "../common/enums.js"
import { PersonId, WikiEntityId } from "../common/ids.js"
import { OptionalColumn } from "../common/primitives.js"

export const WikiEntity = Schema.Struct({
  id: WikiEntityId,
  kind: WikiEntityKind,
})

const TextOrEntityReference = Schema.TaggedUnion({
  FREE_TEXT: { value: Schema.Trimmed },
  ENTITY_REFERENCE: { value: WikiEntityId },
})

// @todo does it make sense to split "Reference" and "Taught by"?
// Taught by is currently for the more personal learning - someone in real life taught you
// Reference is more academic or formal - books, papers, movies, etc.
// But they're all references, no?
// Need to think about how this will be used
const Source = Schema.TaggedUnion({
  PERSONAL_EXPERIENCE: {},
  REFERENCE: {
    title: Schema.Trimmed,
    url: Schema.URLFromString,
  },
  TAUGHT_BY: {
    // People or communities
    value: TextOrEntityReference,
  },
})

function defineClaim<
  const Tag extends SchemaAST.LiteralValue,
  const Fields extends Struct.Fields,
>(props: {
  tag: Tag
  fields: Fields
  applicableKinds: readonly WikiEntityKind[]
  version: number
}) {
  return Schema.TaggedStruct(props.tag, props.fields)
}

const NameClaim = defineClaim({
  tag: "NameClaim",
  applicableKinds: WikiEntityKind.literals,
  version: 1,
  fields: {
    value: Schema.Trimmed,
    language: SupportedLanguage,
    // @todo include in a `context` object?
    location: TextOrEntityReference,
    source: Source,
  },
})

export const PlantingExperienceClaim = defineClaim({
  tag: "PlantingExperienceClaim",
  applicableKinds: ["PLANT", "PLANT_CULTIVAR"],
  version: 1,
  fields: {
    comment: OptionalColumn(Schema.Trimmed),
    language: SupportedLanguage,
    // @todo include in a `context` object?
    location: TextOrEntityReference,
    source: Source,
  },
})

const Claim = Schema.Union([NameClaim])

// Includes Jazz's $createdAt, $updatedAt
export const ClaimRecord = Schema.Struct({
  authorId: PersonId,
  claim: Claim,
})

// Includes Jazz's $createdAt, $updatedAt
export const ExternalSourceRecord = Schema.Struct({
  externalSourceId: Schema.String, // @todo
})
