import { BrowserHttpClient } from "@effect/platform-browser"
import { ClaimsApi } from "@gororobas/claims-domain"
import { Context, Effect, Layer } from "effect"
import { HttpApiClient } from "effect/http-api"

export type ClaimsHttpClient = HttpApiClient.ForApi<typeof ClaimsApi>

const credentialsLayer = Layer.succeed(BrowserHttpClient.RequestInit, {
  credentials: "include",
})

const browserHttpLayer = BrowserHttpClient.layerFetch.pipe(Layer.provide(credentialsLayer))

export class ClaimsApiClientService extends Context.Service<
  ClaimsApiClientService,
  ClaimsHttpClient
>()("claims-web/ClaimsApiClientService") {
  static readonly make = Effect.fn("ClaimsApiClientService.make")(function* () {
    return yield* HttpApiClient.make(ClaimsApi)
  })

  static readonly layer = Layer.effect(this, this.make()).pipe(Layer.provide(browserHttpLayer))
}
