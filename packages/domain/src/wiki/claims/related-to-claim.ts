import { Schema } from "effect"

import { WikiEntityKind } from "../../common/enums.js"
import { OptionalColumn } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const RelatedToClaim = defineClaim({
  id: "RelatedToClaim",
  version: 1,
  fields: {
    entityIds: Schema.Tuple([
      WikiEntityReference(WikiEntityKind.literals),
      WikiEntityReference(WikiEntityKind.literals),
    ]),
    note: OptionalColumn(ClaimNote),
    source: OptionalColumn(ClaimSource),
  },
})
