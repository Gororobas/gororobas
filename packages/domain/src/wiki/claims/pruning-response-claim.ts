import { OptionalColumn } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { PlantPruningResponse } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const PruningResponseClaim = defineClaim({
  id: "PruningResponseClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: PlantPruningResponse,
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
