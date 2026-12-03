import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"

import { SessionStoreService } from "../auth/session-store-service.js"
import { ClaimsServerConfig } from "../config/server-config.js"
import { SyntropediaCatalogService } from "../external-data/syntropedia-catalog-service.js"
import { IdGenLive } from "../id-gen-live.js"
import { JazzBackendSqliteLive } from "../jazz/jazz-runtime-service.js"
import { ClaimsServerAppServicesLive } from "../server-layers.js"
import { migrateExternalData } from "./migrate-external-data.js"
import { migrateGelToJazz } from "./migrate-gel-to-jazz.js"

const ConfigDepsLive = Layer.mergeAll(SessionStoreService.layer, ClaimsServerConfig.layer).pipe(
  Layer.provideMerge([IdGenLive, NodeServices.layer]),
)

const MigrationDepsLive = Layer.mergeAll(
  ClaimsServerAppServicesLive,
  SyntropediaCatalogService.layer,
).pipe(
  Layer.provideMerge(JazzBackendSqliteLive),
  Layer.provideMerge(FetchHttpClient.layer),
  Layer.provideMerge(ConfigDepsLive),
)

const program = Effect.gen(function* () {
  yield* Effect.logInfo("Starting Gel -> Jazz claims migration...")
  const stats = yield* migrateGelToJazz()
  yield* Effect.logInfo("Gel -> Jazz migration complete", stats)

  yield* Effect.logInfo("Fetching Wikidata and GBIF data for migrated articles...")
  const externalStats = yield* migrateExternalData()
  yield* Effect.logInfo("External data migration complete", externalStats)
}).pipe(Effect.provide(MigrationDepsLive))

NodeRuntime.runMain(program)
