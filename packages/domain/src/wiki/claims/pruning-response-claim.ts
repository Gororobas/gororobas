import { PruningResponse } from "../../common/enums.js"
import { OptionalColumn } from "../../common/primitives.js"
import { PartialDate } from "../../common/utils/dates.js"
import { ClaimSource, TextOrEntityReference } from "../figure-out-where-to-place.js"
import { defineClaim } from "./_define-claim.js"

export const PruningResponseClaim = defineClaim({
  tag: "PruningResponseClaim",
  applicableKinds: ["PLANT", "PLANT_CULTIVAR"],
  version: 1,
  fields: {
    value: PruningResponse,
    location: OptionalColumn(TextOrEntityReference),
    date: OptionalColumn(PartialDate),
    source: ClaimSource,
  },
})
