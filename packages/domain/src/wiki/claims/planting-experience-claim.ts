import { OptionalColumn } from "../../common/primitives.js"
import { PartialDate } from "../../common/utils/dates.js"
import { WikiEntityReference } from "../entity-references.js"
import { PlantingMethod, RaisingOutcome } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const PlantingExperienceClaim = defineClaim({
  id: "PlantingExperienceClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: RaisingOutcome,
    plantingMethod: OptionalColumn(PlantingMethod),
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    // @todo observedAt is confusing here: when I planted or when I verified it went well? Perhaps split planting from harvesting like in development cycle
    observedAt: OptionalColumn(PartialDate),
    source: OptionalColumn(ClaimSource),
  },
})
