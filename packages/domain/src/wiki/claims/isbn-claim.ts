import { Schema } from "effect"

import { isbnDigits, isValidIsbn } from "../book-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

const Isbn = Schema.String.check(
  Schema.makeFilter(isValidIsbn, {
    identifier: "Isbn",
    title: "ISBN",
    description: "An ISBN-10 or ISBN-13 with a valid check digit.",
  }),
).pipe(
  Schema.brand("Isbn"),
  Schema.overrideToEquivalence(() => (self, that) => isbnDigits(self) === isbnDigits(that)),
)

export const IsbnClaim = defineClaim({
  id: "IsbnClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["BOOK"]),
    value: Isbn,
  },
})
