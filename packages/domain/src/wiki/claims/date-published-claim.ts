import { PartialDate } from "../../common/utils/dates.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const DatePublishedClaim = defineClaim({
  id: "DatePublishedClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["BOOK", "RESOURCE", "AUDIOVISUAL_WORK"]),
    value: PartialDate,
  },
})
