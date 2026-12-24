import { IntNonNegative, OptionalColumn } from "../../common/primitives.js"
import { makeRange } from "../../common/range.js"
import { WikiEntityReference } from "../entity-references.js"
import { ClaimLocation, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const DevelopmentCycleClaim = defineClaim({
  id: "DevelopmentCycleClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: makeRange({
      bound: IntNonNegative,
      isLessThanOrEqual: (self, that) => self <= that,
      identifier: "DevelopmentCycleRange",
      title: "Development cycle range",
    }),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
