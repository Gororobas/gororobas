import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const ContainedInPlaceClaim = defineClaim({
  id: "ContainedInPlaceClaim",
  version: 1,
  fields: {
    placeId: WikiEntityReference(["PLACE"]),
    parentPlaceId: WikiEntityReference(["PLACE"]),
  },
})
