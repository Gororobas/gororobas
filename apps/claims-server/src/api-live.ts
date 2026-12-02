import { ClaimsApi, ExternalDataFetchTriggerResponse } from "@gororobas/claims-domain"
import { Effect, Layer, Option } from "effect"
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { AuthService } from "./auth/auth-service.js"
import { ClaimsWriteService } from "./claims/claims-write-service.js"
import { ExternalDataService } from "./external-data/external-data-service.js"
import { FetchArticleExternalData } from "./external-data/workflow.js"
import { JazzRoutesLayer } from "./jazz/routes.js"
import { ArticlesByPathService } from "./lenses/articles-by-path-service.js"
import { MediaRoutesLayer } from "./media/routes.js"

const toCookieHeaderOption = (
  request: HttpServerRequest.HttpServerRequest,
): Option.Option<string> => Option.fromNullishOr(request.headers["cookie"])

const credentialsRequestOf = (
  request: HttpServerRequest.HttpServerRequest,
): Option.Option<Request> =>
  Option.map(HttpServerRequest.toURL(request), (url) => {
    const headers = new Headers()
    const cookie = request.headers["cookie"]

    if (cookie !== undefined) {
      headers.set("cookie", cookie)
    }

    return new Request(url.toString(), {
      method: request.method,
      headers,
    })
  })

const attachSetCookieHeader = (headerValue: string) =>
  HttpEffect.appendPreResponseHandler((_req, response) =>
    Effect.succeed(HttpServerResponse.setHeader(response, "set-cookie", headerValue)),
  )

const AuthHandlersLive = HttpApiBuilder.group(ClaimsApi, "auth", (handlers) =>
  handlers
    .handle("getSession", () =>
      Effect.gen(function* () {
        const auth = yield* AuthService
        const request = yield* HttpServerRequest.HttpServerRequest

        return yield* auth.getSession(toCookieHeaderOption(request)).pipe(Effect.orDie)
      }),
    )
    .handle("signInPersona", ({ payload }) =>
      Effect.gen(function* () {
        const auth = yield* AuthService
        const result = yield* auth.signInPersona(payload.profileId)
        yield* attachSetCookieHeader(result.setCookieHeader)

        return result.summary
      }),
    )
    .handle("signUpProfile", ({ payload }) =>
      Effect.gen(function* () {
        const auth = yield* AuthService
        const result = yield* auth.signUpProfile(payload)
        yield* attachSetCookieHeader(result.setCookieHeader)

        return result.profile
      }),
    )
    .handle("signOut", () =>
      Effect.gen(function* () {
        const auth = yield* AuthService
        const request = yield* HttpServerRequest.HttpServerRequest
        const result = yield* auth.signOut(toCookieHeaderOption(request)).pipe(Effect.orDie)
        yield* attachSetCookieHeader(result.clearCookieHeader)

        return result.summary
      }),
    ),
)

const ClaimsHandlersLive = HttpApiBuilder.group(ClaimsApi, "claims", (handlers) =>
  handlers
    .handle("createClaim", ({ payload }) =>
      Effect.gen(function* () {
        const auth = yield* AuthService
        const claimsWrite = yield* ClaimsWriteService
        const articlesByPath = yield* ArticlesByPathService
        const request = yield* HttpServerRequest.HttpServerRequest
        const profile = yield* auth.requireProfile(request)

        const created = yield* claimsWrite.createClaim({
          input: payload,
          authorProfileId: profile.profileId,
          webRequest: credentialsRequestOf(request),
        })

        yield* articlesByPath.refresh

        return created
      }),
    )
    .handle("createArticle", ({ payload }) =>
      Effect.gen(function* () {
        const auth = yield* AuthService
        const claimsWrite = yield* ClaimsWriteService
        const articlesByPath = yield* ArticlesByPathService
        const request = yield* HttpServerRequest.HttpServerRequest
        const profile = yield* auth.requireProfile(request)

        const created = yield* claimsWrite.createArticle({
          input: payload,
          authorProfileId: profile.profileId,
          webRequest: credentialsRequestOf(request),
        })

        yield* articlesByPath.refresh

        return created
      }),
    ),
)

const DiscoveryHandlersLive = HttpApiBuilder.group(ClaimsApi, "discovery", (handlers) =>
  handlers
    .handle("listArticles", () =>
      Effect.gen(function* () {
        const articlesByPath = yield* ArticlesByPathService

        return yield* articlesByPath.listArticles
      }),
    )
    .handle("resolveArticlePath", ({ params }) =>
      Effect.gen(function* () {
        const articlesByPath = yield* ArticlesByPathService

        return yield* articlesByPath.resolvePath(params.path)
      }),
    )
    .handle("getArticleExternalData", ({ params }) =>
      Effect.gen(function* () {
        const externalData = yield* ExternalDataService
        const result = yield* externalData.getArticleExternalData(params.articleId)

        return ExternalDataFetchTriggerResponse.make(result)
      }),
    )
    .handle("triggerExternalDataFetch", ({ params }) =>
      FetchArticleExternalData.execute({ articleId: params.articleId }),
    )
    .handle("reportSlowProperty", ({ payload }) =>
      Effect.logWarning("Slow lens property evaluation reported by client", {
        articleId: payload.articleId,
        lensId: payload.lensId,
        propertyId: payload.propertyId,
        elapsedMs: payload.elapsedMs,
      }).pipe(
        Effect.withSpan("claims-web.slow-property", {
          attributes: {
            "claims.article_id": payload.articleId,
            "claims.lens_id": payload.lensId,
            "claims.property_id": payload.propertyId,
            "claims.elapsed_ms": payload.elapsedMs,
          },
        }),
      ),
    ),
)

const ClaimsApiRoutesLive = Layer.provide(HttpApiBuilder.layer(ClaimsApi), [
  AuthHandlersLive,
  ClaimsHandlersLive,
  DiscoveryHandlersLive,
])

export const ClaimsHttpRoutesLive = Layer.mergeAll(
  ClaimsApiRoutesLive,
  MediaRoutesLayer,
  JazzRoutesLayer,
)
