import { Schema } from "effect"

import { WikiEntityKind } from "../../common/enums.js"
import { OptionalColumn } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

/** Asserts that two or more wiki entities refer to the same real-world thing. */
export const SameAsClaim = defineClaim({
  id: "SameAsClaim",
  version: 1,
  fields: {
    entityIds: Schema.Array(WikiEntityReference(WikiEntityKind.literals)).check(
      Schema.isMinLength(2),
    ),
    note: OptionalColumn(ClaimNote),
    source: OptionalColumn(ClaimSource),
  },
})
