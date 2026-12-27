import { Option, Schema } from "effect"

import { IntNonNegative, OptionalColumn } from "../../common/primitives.js"
import { makeRange } from "../../common/range.js"
import { WikiEntityReference } from "../entity-references.js"
import { PlantDevelopmentStage } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

/** Stages are missing when the person didn't say what they counted from or to: "takes 90 days". */
const DevelopmentPeriod = Schema.Struct({
  from: OptionalColumn(PlantDevelopmentStage),
  to: OptionalColumn(PlantDevelopmentStage),
  days: makeRange({
    bound: IntNonNegative,
    isLessThanOrEqual: (self, that) => self <= that,
    identifier: "DevelopmentCycleDays",
    title: "Development cycle in days",
  }),
}).check(
  Schema.makeFilter(
    ({ from, to }) =>
      Option.isNone(from) ||
      Option.isNone(to) ||
      PlantDevelopmentStage.literals.indexOf(from.value) <
        PlantDevelopmentStage.literals.indexOf(to.value) ||
      `"from" must come before "to"`,
    {
      identifier: "DevelopmentPeriodStagesInOrder",
      title: "Development stages in order",
      description: "The stage counted from happens before the one counted to.",
    },
  ),
)

/** How long a plant takes to go from one stage to another. */
export const PlantDevelopmentCycleClaim = defineClaim({
  id: "PlantDevelopmentCycleClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: DevelopmentPeriod,
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
