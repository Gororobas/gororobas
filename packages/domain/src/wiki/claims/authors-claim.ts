import { NonEmptySet } from "../../common/sets.js"
import { TextOrWikiEntityReference, WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const AuthorsClaim = defineClaim({
  id: "AuthorsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["BOOK", "RESOURCE"]),
    value: NonEmptySet(TextOrWikiEntityReference(["NOTEWORTHY_PERSON", "NOTEWORTHY_ORGANIZATION"])),
  },
})
