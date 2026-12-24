import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { TextOrWikiEntityReference, WikiEntityReference } from "../entity-references.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const BasedInPlacesClaim = defineClaim({
  id: "BasedInPlacesClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["NOTEWORTHY_PERSON", "NOTEWORTHY_ORGANIZATION"]),
    value: NonEmptySet(TextOrWikiEntityReference(["PLACE"])),
    source: OptionalColumn(ClaimSource),
  },
})
