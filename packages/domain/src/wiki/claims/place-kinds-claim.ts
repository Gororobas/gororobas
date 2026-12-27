import { PlaceKind } from "../../common/enums.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const PlaceKindsClaim = defineClaim({
  id: "PlaceKindsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLACE"]),
    value: NonEmptySet(PlaceKind),
  },
})
