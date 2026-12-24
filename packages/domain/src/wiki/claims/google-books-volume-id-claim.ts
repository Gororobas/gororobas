import { GoogleBooksVolumeId } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const GoogleBooksVolumeIdClaim = defineClaim({
  id: "GoogleBooksVolumeIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["BOOK"]),
    value: GoogleBooksVolumeId,
  },
})
