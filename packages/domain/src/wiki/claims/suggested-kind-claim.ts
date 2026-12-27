import { ContentLanguage } from "../../common/content-language.js"
import { NonEmptyTrimmedString } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const SuggestedKindClaim = defineClaim({
  id: "SuggestedKindClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["UNCATEGORIZED"]),
    value: NonEmptyTrimmedString,
    language: ContentLanguage,
  },
})
