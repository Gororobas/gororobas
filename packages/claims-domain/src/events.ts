import { Schema } from "effect"

import { ClaimAdded } from "./claims.js"
import { ExternalDataObserved } from "./external-data.js"

export const WikiEvent = Schema.Union([ClaimAdded, ExternalDataObserved])

export type WikiEvent = typeof WikiEvent.Type
