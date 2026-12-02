import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node"
import { Maple } from "@maple-dev/effect-sdk/server"
import { Config, Effect, Layer } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
// oxlint-disable-next-line effect/use-http-client-service, custom-lint-rules/no-node-apis -- NodeHttpServer.layer requires the Node HTTP server factory.
import * as Http from "node:http"

import { ClaimsHttpRoutesLive } from "./api-live.js"
import { SessionStoreService } from "./auth/session-store-service.js"
import { ClaimsServerConfig } from "./config/server-config.js"
import { IdGenLive } from "./id-gen-live.js"
import { JazzBackendSqliteLive } from "./jazz/jazz-runtime-service.js"
import { ClaimsServerAppServicesLive } from "./server-layers.js"

const TelemetryLive = Maple.layer({
  serviceName: "gororobas-claims-server",
  serviceVersion: "0.0.0",
  endpoint: "http://127.0.0.1:4318",
  environment: "development",
})

const CorsLive = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ClaimsServerConfig

    return HttpRouter.cors({
      allowedOrigins: [config.webOrigin, "http://localhost:4550", "http://127.0.0.1:4550"],
      credentials: true,
    })
  }),
)

const ConfigAndAuthDeps = Layer.mergeAll(SessionStoreService.layer, ClaimsServerConfig.layer).pipe(
  Layer.provideMerge([IdGenLive, FetchHttpClient.layer, TelemetryLive, NodeServices.layer]),
)

const ServerDepsLive = ClaimsServerAppServicesLive.pipe(
  Layer.provideMerge(JazzBackendSqliteLive),
  Layer.provideMerge(ConfigAndAuthDeps),
)

const HttpLive = HttpRouter.serve(Layer.mergeAll(ClaimsHttpRoutesLive, CorsLive)).pipe(
  Layer.provide([
    ServerDepsLive,
    Layer.unwrap(
      Effect.map(Config.Port("API_PORT").pipe(Config.withDefault(4300)), (port) =>
        NodeHttpServer.layer(Http.createServer, { port }),
      ),
    ),
  ]),
  Layer.provide(NodeServices.layer),
)

const program = Layer.launch(HttpLive)

NodeRuntime.runMain(program)
