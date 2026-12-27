import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { AnimalFeedingBehavior } from "../enums.js"
import { ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const AnimalFeedingBehaviorsClaim = defineClaim({
  id: "AnimalFeedingBehaviorsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["ANIMAL"]),
    value: NonEmptySet(AnimalFeedingBehavior),
    note: OptionalColumn(ClaimNote),
    source: OptionalColumn(ClaimSource),
  },
})
