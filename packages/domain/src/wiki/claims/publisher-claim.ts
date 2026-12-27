import { TextOrWikiEntityReference, WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"
export const PublisherClaim = defineClaim({
  id: "PublisherClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["BOOK"]),
    value: TextOrWikiEntityReference(["NOTEWORTHY_ORGANIZATION"]),
  },
})
