import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"

import { ArticleRegistryEntry, AuthSessionSummary, ProfileRecord } from "./articles.js"
import { ClaimAdded, CreateClaimInput } from "./claims.js"
import { ExternalDataObserved } from "./external-data.js"
import { MediaAssetId, ProfileId, WikiArticleId } from "./ids.js"
import { ArticleKind, NonEmptyTrimmedString } from "./primitives.js"
import { ArticlePathTarget, ExternalIdsProjection } from "./projections/server-lenses.js"

export class ClaimsUnauthorizedError extends Schema.TaggedError<ClaimsUnauthorizedError>()(
  "ClaimsUnauthorizedError",
  {
    message: NonEmptyTrimmedString,
  },
  { httpApiStatus: 401 },
) {}

export class ClaimsRateLimitExceededError extends Schema.TaggedError<ClaimsRateLimitExceededError>()(
  "ClaimsRateLimitExceededError",
  {
    message: NonEmptyTrimmedString,
    retryAfterSeconds: Schema.Int,
  },
  { httpApiStatus: 429 },
) {}

export class ClaimsArticleNotFoundError extends Schema.TaggedError<ClaimsArticleNotFoundError>()(
  "ClaimsArticleNotFoundError",
  {
    pathOrId: NonEmptyTrimmedString,
  },
  { httpApiStatus: 404 },
) {}

export class ClaimsValidationError extends Schema.TaggedError<ClaimsValidationError>()(
  "ClaimsValidationError",
  {
    message: NonEmptyTrimmedString,
  },
  { httpApiStatus: 400 },
) {}

export class ClaimsExternalFetchError extends Schema.TaggedError<ClaimsExternalFetchError>()(
  "ClaimsExternalFetchError",
  {
    message: NonEmptyTrimmedString,
  },
  { httpApiStatus: 502 },
) {}

export const SignInPersonaInput = Schema.Struct({
  profileId: ProfileId,
})

export type SignInPersonaInput = typeof SignInPersonaInput.Type

export const SignUpProfileInput = Schema.Struct({
  handle: NonEmptyTrimmedString,
  name: NonEmptyTrimmedString,
  bio: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  location: Schema.OptionFromNullOr(NonEmptyTrimmedString),
})

export type SignUpProfileInput = typeof SignUpProfileInput.Type

export const CreateArticleInput = Schema.Struct({
  kind: ArticleKind,
  legacyHandle: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  initialClaims: Schema.Array(CreateClaimInput.fields.data),
})

export type CreateArticleInput = typeof CreateArticleInput.Type

export const CreateArticleResponse = Schema.Struct({
  article: ArticleRegistryEntry,
  createdClaims: Schema.Array(ClaimAdded),
})

export type CreateArticleResponse = typeof CreateArticleResponse.Type

export const ExternalDataFetchTriggerResponse = Schema.Struct({
  articleId: WikiArticleId,
  externalIds: ExternalIdsProjection,
  observations: Schema.Array(ExternalDataObserved),
})

export type ExternalDataFetchTriggerResponse = typeof ExternalDataFetchTriggerResponse.Type

export const SlowPropertyTelemetryInput = Schema.Struct({
  articleId: WikiArticleId,
  lensId: NonEmptyTrimmedString,
  propertyId: NonEmptyTrimmedString,
  elapsedMs: Schema.Finite,
})

export type SlowPropertyTelemetryInput = typeof SlowPropertyTelemetryInput.Type

export const ArticleIndexItem = Schema.Struct({
  article: ArticleRegistryEntry,
  primaryName: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  scientificName: Schema.OptionFromNullOr(NonEmptyTrimmedString),
  thumbnailMediaAssetId: Schema.OptionFromNullOr(MediaAssetId),
  claimCount: Schema.Int,
})

export type ArticleIndexItem = typeof ArticleIndexItem.Type

export class AuthApiGroup extends HttpApiGroup.make("auth")
  .add(
    HttpApiEndpoint.get("getSession", "/api/auth/session", {
      success: AuthSessionSummary,
    }),
  )
  .add(
    HttpApiEndpoint.post("signInPersona", "/api/auth/sign-in", {
      payload: SignInPersonaInput,
      success: AuthSessionSummary,
      error: [ClaimsValidationError],
    }),
  )
  .add(
    HttpApiEndpoint.post("signUpProfile", "/api/auth/sign-up", {
      payload: SignUpProfileInput,
      success: ProfileRecord.pipe(HttpApiSchema.status(201)),
      error: [ClaimsValidationError],
    }),
  )
  .add(
    HttpApiEndpoint.post("signOut", "/api/auth/sign-out", {
      success: AuthSessionSummary,
    }),
  ) {}

export class ClaimsWriteApiGroup extends HttpApiGroup.make("claims")
  .add(
    HttpApiEndpoint.post("createClaim", "/api/claims", {
      payload: CreateClaimInput,
      success: ClaimAdded.pipe(HttpApiSchema.status(201)),
      error: [
        ClaimsUnauthorizedError,
        ClaimsRateLimitExceededError,
        ClaimsArticleNotFoundError,
        ClaimsValidationError,
      ],
    }),
  )
  .add(
    HttpApiEndpoint.post("createArticle", "/api/articles", {
      payload: CreateArticleInput,
      success: CreateArticleResponse.pipe(HttpApiSchema.status(201)),
      error: [ClaimsUnauthorizedError, ClaimsRateLimitExceededError, ClaimsValidationError],
    }),
  ) {}

export class DiscoveryApiGroup extends HttpApiGroup.make("discovery")
  .add(
    HttpApiEndpoint.get("listArticles", "/api/articles", {
      success: Schema.Array(ArticleIndexItem),
    }),
  )
  .add(
    HttpApiEndpoint.get("resolveArticlePath", "/api/paths/:path", {
      params: Schema.Struct({ path: NonEmptyTrimmedString }),
      success: ArticlePathTarget,
      error: [ClaimsArticleNotFoundError],
    }),
  )
  .add(
    HttpApiEndpoint.get("getArticleExternalData", "/api/articles/:articleId/external-data", {
      params: Schema.Struct({ articleId: WikiArticleId }),
      success: ExternalDataFetchTriggerResponse,
      error: [ClaimsArticleNotFoundError],
    }),
  )
  .add(
    HttpApiEndpoint.post(
      "triggerExternalDataFetch",
      "/api/articles/:articleId/external-data/fetch",
      {
        params: Schema.Struct({ articleId: WikiArticleId }),
        success: ExternalDataFetchTriggerResponse,
        error: [ClaimsArticleNotFoundError, ClaimsExternalFetchError],
      },
    ),
  )
  .add(
    HttpApiEndpoint.post("reportSlowProperty", "/api/telemetry/slow-property", {
      payload: SlowPropertyTelemetryInput,
      success: HttpApiSchema.NoContent,
    }),
  ) {}

export const ClaimsApi = HttpApi.make("ClaimsApi")
  .add(AuthApiGroup)
  .add(ClaimsWriteApiGroup)
  .add(DiscoveryApiGroup)
