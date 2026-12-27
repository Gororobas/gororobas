import { ContentLanguage } from "../../common/content-language.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const InLanguageClaim = defineClaim({
  id: "InLanguageClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["BOOK", "AUDIOVISUAL_WORK", "RESOURCE"]),
    value: ContentLanguage,
  },
})
