import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { OrganizationType } from "../enums.js"
import { ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const OrganizationTypesClaim = defineClaim({
  id: "OrganizationTypesClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["NOTEWORTHY_ORGANIZATION"]),
    value: NonEmptySet(OrganizationType),
    source: OptionalColumn(ClaimSource),
  },
})
