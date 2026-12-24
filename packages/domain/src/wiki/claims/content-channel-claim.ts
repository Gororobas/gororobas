import { Schema } from "effect"

import { HttpUrl } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { ContentChannelType } from "../enums.js"
import { defineClaim } from "./_define-claim.js"

export const ContentChannelClaim = defineClaim({
  id: "ContentChannelClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["NOTEWORTHY_PERSON", "NOTEWORTHY_ORGANIZATION"]),
    value: Schema.Struct({ type: ContentChannelType, url: HttpUrl }),
  },
})
