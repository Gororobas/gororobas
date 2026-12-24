import { Schema } from "effect"

import { ContentLanguage } from "../../common/content-language.js"
import { GrammaticalGender, WikiEntityKind } from "../../common/enums.js"
import { OptionalColumn } from "../../common/primitives.js"
import { WikiEntityReference } from "../entity-references.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const NameClaim = defineClaim({
  id: "NameClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(WikiEntityKind.literals),
    value: Schema.Trimmed,
    language: ContentLanguage,
    grammaticalGender: OptionalColumn(GrammaticalGender),
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
