import { Schema } from "effect"

import { ContentLanguage } from "../../common/content-language.js"
import { HttpUrl, NonEmptyTrimmedString, OptionalColumn } from "../../common/primitives.js"
import {
  TextOrWikiEntityOrProfileReference,
  TextOrWikiEntityReference,
} from "../entity-references.js"

// TAUGHT_BY is who you learned from, REFERENCE is the work you read or watched
export const ClaimSource = Schema.TaggedUnion({
  PERSONAL_EXPERIENCE: {},
  REFERENCE: {
    work: TextOrWikiEntityReference(["BOOK", "RESOURCE", "AUDIOVISUAL_WORK"]),
    url: OptionalColumn(HttpUrl),
  },
  TAUGHT_BY: {
    // People or communities
    value: TextOrWikiEntityOrProfileReference(["NOTEWORTHY_PERSON", "NOTEWORTHY_ORGANIZATION"]),
  },
})

/** Where a contextualized claim was observed. */
export const ClaimLocation = TextOrWikiEntityReference(["PLACE"])

/** What the claimant adds in their own words, in the language they wrote it. */
export const ClaimNote = Schema.Struct({
  text: NonEmptyTrimmedString.check(Schema.isMaxLength(500)),
  language: ContentLanguage,
})
