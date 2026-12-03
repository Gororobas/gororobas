/**
 * Gel export CLI
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { IdGen } from "@gororobas/domain"
import { Effect } from "effect"
import { Layer } from "effect"
import { Command } from "effect/cli"
import { KeyValueStore } from "effect/persistence"
import { v7 } from "uuid"

import { GelClientLive } from "./gel-client.js"
import { migrate } from "./migration.js"
import { MigrationContextLive } from "./services/migration-context.js"

Command.run(migrate, { version: "0.0.0" }).pipe(
  Effect.provide(
    MigrationContextLive.pipe(
      Layer.provide(
        KeyValueStore.layerFileSystem(new URL("../debug/id-mappings", import.meta.url).pathname),
      ),
      Layer.provideMerge(
        Layer.mergeAll(
          NodeServices.layer,
          GelClientLive,
          Layer.succeed(IdGen, { generate: () => v7() }),
        ),
      ),
    ),
  ),
  NodeRuntime.runMain,
)
