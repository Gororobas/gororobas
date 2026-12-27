import { Schema } from "effect"

import { OptionalColumn } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { AnimalDirectUse, AnimalEcologicalRole, AnimalHazard } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

const AnimalUseOrRole = Schema.TaggedUnion({
  DIRECT_USE: { use: AnimalDirectUse },
  ECOLOGICAL_ROLE: { role: AnimalEcologicalRole },
  HAZARD: { hazard: AnimalHazard },
})

export const AnimalUseOrRoleClaim = defineClaim({
  id: "AnimalUseOrRoleClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["ANIMAL"]),
    value: AnimalUseOrRole,
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
