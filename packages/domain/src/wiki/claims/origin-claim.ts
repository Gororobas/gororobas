import { OptionalColumn } from "../../common/primitives.js"
import { TextOrWikiEntityReference, WikiEntityReference } from "../entity-references.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const OriginClaim = defineClaim({
  id: "OriginClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR", "ANIMAL"]),
    value: TextOrWikiEntityReference(["PLACE"]),
    source: OptionalColumn(ClaimSource),
  },
})
