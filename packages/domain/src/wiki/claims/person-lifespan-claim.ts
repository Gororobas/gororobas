import { OptionalColumn } from "../../common/primitives.js"
import { makeRange } from "../../common/range.js"
import { PartialDate, isPartialDateNotAfter } from "../../common/utils/dates.js"
import { WikiEntityReference } from "../entity-references.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const PersonLifespanClaim = defineClaim({
  id: "PersonLifespanClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["NOTEWORTHY_PERSON"]),
    value: makeRange({
      bound: PartialDate,
      keys: { min: "born", max: "died" },
      isLessThanOrEqual: isPartialDateNotAfter,
      identifier: "PersonLifespan",
      title: "Person lifespan",
    }),
    source: OptionalColumn(ClaimSource),
  },
})
