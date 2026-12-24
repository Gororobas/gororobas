import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { AnimalFeedingBehavior } from "../enums.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const AnimalFeedingBehaviorsClaim = defineClaim({
  id: "AnimalFeedingBehaviorsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["ANIMAL"]),
    value: NonEmptySet(AnimalFeedingBehavior),
    source: OptionalColumn(ClaimSource),
  },
})
