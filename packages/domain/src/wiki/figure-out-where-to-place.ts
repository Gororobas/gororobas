import { Schema } from "effect"

import { WikiEntityId } from "../common/ids.js"

export const TextOrEntityReference = Schema.TaggedUnion({
  FREE_TEXT: { value: Schema.Trimmed },
  ENTITY_REFERENCE: { value: WikiEntityId },
})

// @todo does it make sense to split "Reference" and "Taught by"?
// Taught by is currently for the more personal learning - someone in real life taught you
// Reference is more academic or formal - books, papers, movies, etc.
// But they're all references, no?
// Need to think about how this will be used
export const ClaimSource = Schema.TaggedUnion({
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
