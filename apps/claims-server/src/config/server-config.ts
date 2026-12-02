import { Config, Context, Effect, Layer, Path } from "effect"

const loadServerConfigValues = Effect.fn("ClaimsServerConfig.load")(function* () {
  const path = yield* Path.Path
  const port = yield* Config.Port("API_PORT").pipe(Config.withDefault(4300))

  const webOrigin = yield* Config.String("WEB_ORIGIN").pipe(
    Config.withDefault("http://localhost:4550"),
  )

  const rawDataDir = yield* Config.String("JAZZ_DATA_DIR").pipe(
    Config.withDefault("apps/claims-server/data/jazz"),
  )

  const rawGelDebugDir = yield* Config.String("GEL_DEBUG_DIR").pipe(
    Config.withDefault("packages/migration/debug"),
  )

  const rawSyntropediaPath = yield* Config.String("SYNTROPEDIA_PATH").pipe(
    Config.withDefault("apps/server/scripts/syntropedia/syntropedia-plants.json"),
  )

  const otelEndpoint = yield* Config.String("OTEL_ENDPOINT").pipe(
    Config.withDefault("http://127.0.0.1:4318"),
  )

  return {
    port,
    webOrigin,
    jazzDataDir: path.resolve(rawDataDir),
    gelDebugDir: path.resolve(rawGelDebugDir),
    syntropediaPath: path.resolve(rawSyntropediaPath),
    otelEndpoint,
  }
})

export type ClaimsServerConfigValues = Effect.Success<ReturnType<typeof loadServerConfigValues>>

export class ClaimsServerConfig extends Context.Service<
  ClaimsServerConfig,
  ClaimsServerConfigValues
>()("claims-server/ClaimsServerConfig") {
  static readonly make = Effect.fn("ClaimsServerConfig.make")(function* () {
    return yield* loadServerConfigValues()
  })

  static readonly layer = Layer.effect(this, this.make())
}
