import { HttpUrl } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const WebsiteClaim = defineClaim({
  id: "WebsiteClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference([
      "BOOK",
      "AUDIOVISUAL_WORK",
      "NOTEWORTHY_ORGANIZATION",
      "NOTEWORTHY_PERSON",
    ]),
    value: HttpUrl,
  },
})
