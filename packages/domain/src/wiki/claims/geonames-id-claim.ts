import { GeoNamesId } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const GeonamesIdClaim = defineClaim({
  id: "GeonamesIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLACE"]),
    value: GeoNamesId,
  },
})
