import { SyntropediaPlantId } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const SyntropediaPlantIdClaim = defineClaim({
  id: "SyntropediaPlantIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT"]),
    value: SyntropediaPlantId,
  },
})
