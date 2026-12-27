import { ContentLanguage } from "../../common/content-language.js"
import { NonEmptyTrimmedString, OptionalColumn } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const PersonOccupationClaim = defineClaim({
  id: "PersonOccupationClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["NOTEWORTHY_PERSON"]),
    value: NonEmptyTrimmedString,
    language: ContentLanguage,
    source: OptionalColumn(ClaimSource),
  },
})
