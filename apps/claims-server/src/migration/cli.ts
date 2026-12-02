import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"

import { SessionStoreService } from "../auth/session-store-service.js"
import { ClaimsServerConfig } from "../config/server-config.js"
import { SyntropediaCatalogService } from "../external-data/syntropedia-catalog-service.js"
import { IdGenLive } from "../id-gen-live.js"
import { JazzBackendSqliteLive } from "../jazz/jazz-runtime-service.js"
import { migrateGelToJazz } from "./migrate-gel-to-jazz.js"

const ConfigDepsLive = Layer.mergeAll(SessionStoreService.layer, ClaimsServerConfig.layer).pipe(
  Layer.provideMerge([IdGenLive, NodeServices.layer]),
)

const MigrationDepsLive = Layer.mergeAll(
  JazzBackendSqliteLive,
  SyntropediaCatalogService.layer,
).pipe(Layer.provideMerge(ConfigDepsLive))

const program = Effect.gen(function* () {
  yield* Effect.logInfo("Starting Gel -> Jazz claims migration...")
  const stats = yield* migrateGelToJazz()
  yield* Effect.logInfo("Gel -> Jazz migration complete", stats)
}).pipe(Effect.provide(MigrationDepsLive))

NodeRuntime.runMain(program)
