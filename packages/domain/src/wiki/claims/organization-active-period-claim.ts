import { OptionalColumn } from "../../common/primitives.js"
import { makeRange } from "../../common/range.js"
import { isPartialDateNotAfter, PartialDate } from "../../common/utils/dates.js"
import { WikiEntityReference } from "../entity-references.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const OrganizationActivePeriodClaim = defineClaim({
  id: "OrganizationActivePeriodClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["NOTEWORTHY_ORGANIZATION"]),
    value: makeRange({
      bound: PartialDate,
      keys: { min: "founded", max: "dissolved" },
      isLessThanOrEqual: isPartialDateNotAfter,
      identifier: "OrganizationActivePeriod",
      title: "Organization active period",
    }),
    source: OptionalColumn(ClaimSource),
  },
})
