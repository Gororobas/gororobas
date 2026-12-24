import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { AnimalUsageByHumans } from "../enums.js"
import { ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const AnimalUsesByHumansClaim = defineClaim({
  id: "AnimalUsesByHumansClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["ANIMAL"]),
    value: NonEmptySet(AnimalUsageByHumans),
    note: OptionalColumn(ClaimNote),
    source: OptionalColumn(ClaimSource),
  },
})
