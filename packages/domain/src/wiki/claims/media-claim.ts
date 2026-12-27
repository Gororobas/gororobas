import { WikiEntityKind } from "../../common/enums.js"
import { MediaAssetId } from "../../common/ids.js"
import { OptionalColumn } from "../../common/primitives.js"
import { PartialDate } from "../../common/utils/dates.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const MediaClaim = defineClaim({
  id: "MediaClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(WikiEntityKind.literals),
    value: MediaAssetId,
    observedAt: OptionalColumn(PartialDate),
  },
})
