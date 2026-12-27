import { WikiEntityReference } from "../entity-references.js"
import { TmdbWorkId } from "../external-sources/tmdb.schema.js"
import { defineClaim } from "./_define-claim.js"

export const TmdbIdClaim = defineClaim({
  id: "TmdbIdClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["AUDIOVISUAL_WORK"]),
    value: TmdbWorkId,
  },
})
