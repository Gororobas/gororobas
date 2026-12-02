import { Effect, FileSystem, Option, Path, Result, Schema, Stream } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"

import { ClaimsServerConfig } from "../config/server-config.js"

const DebugImageJson = Schema.Struct({
  latest_source: Schema.Struct({
    sanity_id: Schema.String,
  }),
})

const sanityIdPattern = /^image-([a-f0-9]{40})-(\d+)x(\d+)-(jpg|jpeg|png|webp|avif|gif|svg)$/

const buildSanityUrl = (sanityId: string): Option.Option<string> =>
  Option.map(
    Option.fromNullishOr(sanityIdPattern.exec(sanityId)),
    (matched) =>
      `https://cdn.sanity.io/images/4wdqd7lo/production/${matched[1]}-${matched[2]}x${matched[3]}.${matched[4]}`,
  )

export const MediaRoutesLayer = HttpRouter.add(
  "GET",
  "/media/:assetId",
  Effect.fn("MediaRoutes.getAsset")(function* () {
    const routeCtx = yield* HttpRouter.RouteContext
    const assetId = routeCtx.params["assetId"] ?? ""

    if (assetId === "" || !/^[0-9a-f-]+$/i.test(assetId)) {
      return HttpServerResponse.text("Invalid media asset ID", { status: 400 })
    }

    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const config = yield* ClaimsServerConfig

    const metadataPath = path.join(config.gelDebugDir, "images", `${assetId}.json`)
    const existsOutcome = yield* Effect.result(fs.exists(metadataPath))

    if (Result.isFailure(existsOutcome) || !existsOutcome.success) {
      return HttpServerResponse.text("Media asset not found", { status: 404 })
    }

    const rawOutcome = yield* Effect.result(
      fs.stream(metadataPath).pipe(Stream.decodeText(), Stream.mkString),
    )

    const raw = Result.isSuccess(rawOutcome) ? rawOutcome.success : ""

    const parsed = Schema.decodeOption(Schema.fromJsonString(DebugImageJson))(raw)
    const sanityUrl = Option.flatMap(parsed, (img) => buildSanityUrl(img.latest_source.sanity_id))

    return Option.match(sanityUrl, {
      onNone: () => HttpServerResponse.text("Media URL unavailable", { status: 404 }),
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
