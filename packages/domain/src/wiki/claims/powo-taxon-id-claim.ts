import { PowoTaxonId } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const PowoTaxonIdClaim = defineClaim({
  id: "PowoTaxonIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT"]),
    value: PowoTaxonId,
  },
})
