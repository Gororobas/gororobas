import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { ToolUsage } from "../enums.js"
import { ClaimLocation, ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

export const ToolUsesClaim = defineClaim({
  id: "ToolUsesClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["TOOL"]),
    value: NonEmptySet(ToolUsage),
    note: OptionalColumn(ClaimNote),
    location: OptionalColumn(ClaimLocation),
    source: OptionalColumn(ClaimSource),
  },
})
