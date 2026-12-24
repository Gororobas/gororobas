import { WikiEntityReference } from "../entity-references.js"
import { AudiovisualFormat } from "../enums.js"
import { defineClaim } from "./_define-claim.js"

export const AudiovisualFormatClaim = defineClaim({
  id: "AudiovisualFormatClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["AUDIOVISUAL_WORK"]),
    value: AudiovisualFormat,
  },
})
