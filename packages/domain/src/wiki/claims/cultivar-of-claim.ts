import { OptionalColumn } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const CultivarOfClaim = defineClaim({
  id: "CultivarOfClaim",
  version: 1,
  fields: {
    cultivarId: WikiEntityReference(["PLANT_CULTIVAR"]),
    plantId: WikiEntityReference(["PLANT"]),
    source: OptionalColumn(ClaimSource),
  },
})
