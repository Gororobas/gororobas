import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { PlantGrowthForm } from "../enums.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const PlantGrowthFormsClaim = defineClaim({
  id: "PlantGrowthFormsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: NonEmptySet(PlantGrowthForm),
    source: OptionalColumn(ClaimSource),
  },
})
