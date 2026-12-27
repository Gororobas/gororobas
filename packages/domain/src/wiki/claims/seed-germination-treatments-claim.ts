import { HashSet, Schema } from "effect"

import { OptionalColumn } from "../../common/primitives.js"
import { NonEmptySet } from "../../common/sets.js"
import { WikiEntityReference } from "../entity-references.js"
import { SeedGerminationTreatment } from "../enums.js"
import { ClaimNote, ClaimSource } from "./_claim-context.js"
import { defineClaim } from "./_define-claim.js"

const Treatments = NonEmptySet(SeedGerminationTreatment).check(
  Schema.makeFilter(
    (treatments) =>
      !HashSet.has(treatments, "NONE") ||
      HashSet.size(treatments) === 1 ||
      "NONE cannot be combined with other germination treatments",
    {
      identifier: "ConsistentGerminationTreatments",
      title: "Consistent germination treatments",
      description: "A seed either needs no treatment or one or more specific treatments.",
    },
  ),
)

/** Pre-germination treatments that help a plant's seeds break dormancy and sprout. */
export const SeedGerminationTreatmentsClaim = defineClaim({
  id: "SeedGerminationTreatmentsClaim",
  version: 1,
  fields: {
    entityId: WikiEntityReference(["PLANT", "PLANT_CULTIVAR"]),
    value: Treatments,
    note: OptionalColumn(ClaimNote),
    source: OptionalColumn(ClaimSource),
  },
})
