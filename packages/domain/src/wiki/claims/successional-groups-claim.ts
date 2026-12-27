import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { SuccessionalGroup } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const SuccessionalGroupsClaim = defineClaim({
  id: "SuccessionalGroupsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: NonEmptySet(SuccessionalGroup),
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
