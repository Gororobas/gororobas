import {
  ClaimsArticleNotFoundError,
  ClaimsExternalFetchError,
  ExternalDataFetchTriggerResponse,
  WikiArticleId,
} from "@gororobas/claims-domain"
import { Effect, Layer, Schema } from "effect"
import { Workflow } from "effect/workflow"

import { ExternalDataService } from "./external-data-service.js"

export const FetchArticleExternalDataPayload = Schema.Struct({
  articleId: WikiArticleId,
})

export type FetchArticleExternalDataPayload = typeof FetchArticleExternalDataPayload.Type

export const FetchArticleExternalData = Workflow.make("FetchClaimsArticleExternalData/v1", {
  payload: FetchArticleExternalDataPayload.fields,
  success: ExternalDataFetchTriggerResponse,
  error: Schema.Union([ClaimsArticleNotFoundError, ClaimsExternalFetchError]),
  idempotencyKey: ({ articleId }) => articleId,
})

export const FetchArticleExternalDataLive = FetchArticleExternalData.toLayer(
  Effect.fn("FetchArticleExternalData.run")(function* (payload) {
    const externalData = yield* ExternalDataService
    const result = yield* externalData.fetchAndPersistArticle(payload.articleId)

    return ExternalDataFetchTriggerResponse.make(result)
  }),
)

export const ExternalDataWorkflowLayer = Layer.suspend(() => FetchArticleExternalDataLive)
