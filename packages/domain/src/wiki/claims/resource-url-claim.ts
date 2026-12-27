import { HttpUrl } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const ResourceUrlClaim = defineClaim({
  id: "ResourceUrlClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["RESOURCE"]),
    value: HttpUrl,
  },
})
