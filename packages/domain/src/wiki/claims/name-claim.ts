import { Schema } from "effect"

import { ContentLanguage } from "../../common/content-language.js"
import { WikiEntityKind } from "../../common/enums.js"
import { OptionalColumn } from "../../common/primitives.js"
import { ClaimSource, TextOrEntityReference } from "../figure-out-where-to-place.js"
import { defineClaim } from "./_define-claim.js"

export const NameClaim = defineClaim({
  tag: "NameClaim",
  applicableKinds: WikiEntityKind.literals,
  version: 1,
  fields: {
    value: Schema.Trimmed,
    language: ContentLanguage,
    location: OptionalColumn(TextOrEntityReference),
    source: ClaimSource,
  },
})
