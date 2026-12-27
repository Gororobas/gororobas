import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { PlantPropagationMethod } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const PlantPropagationMethodsClaim = defineClaim({
  id: "PlantPropagationMethodsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: NonEmptySet(PlantPropagationMethod),
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
