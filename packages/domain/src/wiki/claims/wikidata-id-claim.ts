import { WikiEntityKind } from "../../common/enums.js"
import { WikidataId } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const WikidataIdClaim = defineClaim({
  id: "WikidataIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(WikiEntityKind.literals),
    value: WikidataId,
  },
})
