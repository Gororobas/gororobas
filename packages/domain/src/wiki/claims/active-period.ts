import { makeRange } from "../../common/range.js"
import { isPartialDateNotAfter, PartialDate } from "../../common/utils/dates.js"
import { defineClaim } from "./_define-claim.js"

export const ActivePeriodClaim = defineClaim({
  tag: "ActivePeriodClaim",
  applicableKinds: ["NOTEWORTHY_ORGANIZATION"],
  version: 1,
  fields: {
    value: makeRange({
      bound: PartialDate,
      keys: { min: "founded", max: "dissolved" },
      isLessThanOrEqual: isPartialDateNotAfter,
      identifier: "ActivePeriod",
      title: "Active period",
    }),
  },
})
