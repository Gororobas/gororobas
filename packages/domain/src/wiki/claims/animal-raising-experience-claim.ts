import { OptionalColumn } from "../../common/primitives.js"
import { PartialDate } from "../../common/utils/dates.js"
import { WikiEntityReference } from "../entity-references.js"
import { RaisingOutcome } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const AnimalRaisingExperienceClaim = defineClaim({
  id: "AnimalRaisingExperienceClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["ANIMAL"]),
    value: RaisingOutcome,
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    observedAt: OptionalColumn(PartialDate),
    source: OptionalColumn(ClaimSource),
  },
})
