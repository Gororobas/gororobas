import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { AnimalRole } from "../enums.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const AnimalRolesClaim = defineClaim({
  id: "AnimalRolesClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["ANIMAL"]),
    value: NonEmptySet(AnimalRole),
    source: OptionalColumn(ClaimSource),
  },
})
