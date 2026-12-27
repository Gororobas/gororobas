import { Schema } from "effect"

import { OptionalColumn } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import {
  PlantDirectUse,
  PlantEcologicalRole,
  PlantHazard,
  PlantPart,
  PlantUsePrecaution,
} from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

const PlantUseOrRole = Schema.TaggedUnion({
  DIRECT_USE: {
    use: PlantDirectUse,
    /** Missing when the person didn't say which: it isn't the same as the whole plant. */
    part: OptionalColumn(PlantPart),
    /** Missing when the person didn't say, which is never "safe"; empty when they know of none. */
    precautions: OptionalColumn(Schema.HashSet(PlantUsePrecaution)),
  },
  HAZARD: {
    hazard: PlantHazard,
    /** Missing when the person didn't say which: it isn't the same as the whole plant. */
    part: OptionalColumn(PlantPart),
  },
  ECOLOGICAL_ROLE: {
    role: PlantEcologicalRole,
  },
})

export const PlantUseOrRoleClaim = defineClaim({
  id: "PlantUseOrRoleClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: PlantUseOrRole,
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
