import { Schema } from "effect"

import { WikiEntityKind } from "../common/enums.js"
import { PersonId, WikiEntityId } from "../common/ids.js"
import { ActivePeriodClaim } from "./claims/active-period.js"
import { NameClaim } from "./claims/name-claim.js"
import { PruningResponseClaim } from "./claims/pruning-response-claim.js"

export const WikiEntity = Schema.Struct({
  id: WikiEntityId,
  kind: WikiEntityKind,
})

const Claim = Schema.Union([NameClaim, PruningResponseClaim, ActivePeriodClaim])

// Includes Jazz's $createdAt, $updatedAt
export const ClaimRecord = Schema.Struct({
  authorId: PersonId,
  claim: Claim,
})

// Includes Jazz's $createdAt, $updatedAt
export const ExternalSourceRecord = Schema.Struct({
  externalSourceId: Schema.String, // @todo
})
