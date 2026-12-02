import { app, jazzPermissions } from "@gororobas/claims-domain"
import { Effect, FileSystem, Layer } from "effect"
import { files, memory, sqlite } from "jazz-tools/backend"
import { JazzBackend } from "jazz-tools/effect/backend"

import { SessionStoreService } from "../auth/session-store-service.js"
import { ClaimsServerConfig } from "../config/server-config.js"

/**
 * Persistent SQLite-backed Jazz backend mounting local-first reads + authority-gated writes.
 */
export const JazzBackendSqliteLive = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ClaimsServerConfig
    const fs = yield* FileSystem.FileSystem
    const sessionStore = yield* SessionStoreService
    const runtimeContext = yield* Effect.context<never>()
    const runAuth = Effect.runPromiseWith(runtimeContext)

    yield* fs.makeDirectory(config.jazzDataDir, { recursive: true })

    return JazzBackend.layer({
      app,
      permissions: jazzPermissions,
      store: sqlite({
        path: config.jazzDataDir,
        blobs: files(),
      }),
      allowedOrigins: [config.webOrigin, "http://localhost:4550", "http://127.0.0.1:4550"],
      authenticate: (request) => runAuth(sessionStore.authenticateWebRequest(request)),
    })
  }),
)

/**
 * Ephemeral in-memory Jazz backend for deterministic integration tests.
 */
export const JazzBackendMemoryTest = Layer.unwrap(
  Effect.gen(function* () {
    const sessionStore = yield* SessionStoreService
    const runtimeContext = yield* Effect.context<never>()
    const runAuth = Effect.runPromiseWith(runtimeContext)

    return JazzBackend.layer({
      app,
      permissions: jazzPermissions,
      store: memory(),
      allowedOrigins: ["http://localhost:4550", "http://127.0.0.1:4550"],
      authenticate: (request) => runAuth(sessionStore.authenticateWebRequest(request)),
    })
  }),
)
