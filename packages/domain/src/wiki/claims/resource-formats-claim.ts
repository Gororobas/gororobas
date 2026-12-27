import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { ResourceFormat } from "../enums.js"
import { defineClaim } from "./_define-claim.js"

export const ResourceFormatsClaim = defineClaim({
  id: "ResourceFormatsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["RESOURCE"]),
    value: NonEmptySet(ResourceFormat),
  },
})
