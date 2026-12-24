import { Schema } from "effect"

import { WikiEntityKind } from "../common/enums.js"
import { PersonId, WikiEntityId } from "../common/ids.js"
import { Claim } from "./claims/index.js"

export const WikiEntity = Schema.Struct({
  id: WikiEntityId,
  kind: WikiEntityKind,
})

// Includes Jazz's $createdAt, $updatedAt
export const ClaimRecord = Schema.Struct({
  authorId: PersonId,
  claim: Claim,
})

// Includes Jazz's $createdAt, $updatedAt
export const ExternalSourceRecord = Schema.Struct({
  externalSourceId: Schema.String, // @todo
})
