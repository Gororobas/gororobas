import { NonEmptySet } from "../../common/sets.js"
import { TextOrWikiEntityReference, WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const DirectorsClaim = defineClaim({
  id: "DirectorsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["AUDIOVISUAL_WORK"]),
    value: NonEmptySet(TextOrWikiEntityReference(["NOTEWORTHY_PERSON"])),
  },
})
