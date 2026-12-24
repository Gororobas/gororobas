import { GbifTaxonId } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const GbifTaxonIdClaim = defineClaim({
  id: "GbifTaxonIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "ANIMAL"]),
    value: GbifTaxonId,
  },
})
