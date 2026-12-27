import { WhosOnFirstId } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const WhosOnFirstIdClaim = defineClaim({
  id: "WhosOnFirstIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLACE"]),
    value: WhosOnFirstId,
  },
})
