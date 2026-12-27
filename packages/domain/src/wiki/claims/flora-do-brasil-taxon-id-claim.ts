import { FloraDoBrasilTaxonId } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const FloraDoBrasilTaxonIdClaim = defineClaim({
  id: "FloraDoBrasilTaxonIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT"]),
    value: FloraDoBrasilTaxonId,
  },
})
