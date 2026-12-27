import { UsdaPlantsSymbol } from "../../common/external-identifiers.js"
import { WikiEntityReference } from "../entity-references.js"
import { defineClaim } from "./_define-claim.js"

export const UsdaPlantsSymbolClaim = defineClaim({
  id: "UsdaPlantsSymbolClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT"]),
    value: UsdaPlantsSymbol,
  },
})
