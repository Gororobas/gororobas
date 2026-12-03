import {
  Array as EffectArray,
  Effect,
  FileSystem,
  HashMap,
  Layer,
  Option,
  Path,
  Schema,
  Stream,
} from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"

import { ClaimsServerConfig } from "../config/server-config.js"

const DebugImageJson = Schema.Struct({
  id: Schema.String,
  latest_source: Schema.Struct({
    sanity_id: Schema.String,
  }),
})

const decodeDebugImage = Schema.decodeOption(Schema.fromJsonString(DebugImageJson))

const sanityIdPattern = /^image-([a-f0-9]{40})-(\d+)x(\d+)-(jpg|jpeg|png|webp|avif|gif|svg)$/

const buildSanityUrl = (sanityId: string): Option.Option<string> =>
  Option.map(
    Option.fromNullishOr(sanityIdPattern.exec(sanityId)),
    (matched) =>
      `https://cdn.sanity.io/images/4wdqd7lo/production/${matched[1]}-${matched[2]}x${matched[3]}.${matched[4]}`,
  )

/**
 * The migration's debug files are named after the legacy (Gel) image ID, while claims point at the
 * migrated asset ID stored inside each file, so assets are found through an index of those.
 */
export const MediaRoutesLayer = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const config = yield* ClaimsServerConfig
    const imagesDir = path.join(config.gelDebugDir, "images")

    const loadSanityUrlsByAssetId = Effect.gen(function* () {
      const names = yield* fs.readDirectory(imagesDir)

      const entries = yield* Effect.forEach(
        names.filter((name) => name.endsWith(".json")),
        (name) =>
          fs.stream(path.join(imagesDir, name)).pipe(
            Stream.decodeText(),
            Stream.mkString,
            Effect.map((raw) =>
              Option.flatMap(decodeDebugImage(raw), (image) =>
                Option.map(
                  buildSanityUrl(image.latest_source.sanity_id),
                  (url) => [image.id, url] as const,
                ),
              ),
            ),
          ),
        { concurrency: 16 },
      )

      return HashMap.fromIterable(EffectArray.getSomes(entries))
    }).pipe(Effect.orElseSucceed(() => HashMap.empty<string, string>()))

    const sanityUrlsByAssetId = yield* Effect.cached(loadSanityUrlsByAssetId)

    return HttpRouter.add(
      "GET",
      "/media/:assetId",
      Effect.fn("MediaRoutes.getAsset")(function* () {
        const routeCtx = yield* HttpRouter.RouteContext
        const assetId = routeCtx.params["assetId"] ?? ""

        if (assetId === "" || !/^[0-9a-f-]+$/i.test(assetId)) {
          return HttpServerResponse.text("Invalid media asset ID", { status: 400 })
        }

        const sanityUrl = HashMap.get(yield* sanityUrlsByAssetId, assetId)

        return Option.match(sanityUrl, {
          onNone: () => HttpServerResponse.text("Media asset not found", { status: 404 }),
          onSome: (url) =>
            HttpServerResponse.empty({
              status: 302,
              headers: {
                location: url,
                "cache-control": "public, max-age=86400",
              },
            }),
        })
      }),
    )
  }),
)
