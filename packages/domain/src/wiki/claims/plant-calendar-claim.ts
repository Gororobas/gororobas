import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { Month } from "../../common/utils/dates.js"
import { WikiEntityReference } from "../entity-references.js"
import { PlantCalendarActivity } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

/** The months something happens to a plant every year, somewhere: months mean little without a place. */
export const PlantCalendarClaim = defineClaim({
  id: "PlantCalendarClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    activity: PlantCalendarActivity,
    /** A set rather than a range: seasons cross the new year, and some come twice a year. */
    value: NonEmptySet(Month),
    /** Timing that months don't capture: "after the first rains", "on São José's day". */
    note: OptionalColumn(ClaimNote),
    location: ClaimLocation,
    source: OptionalColumn(ClaimSource),
  },
})
