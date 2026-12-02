import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

export const LensId = Schema.Literals(["overview", "agroforestry", "culinary", "botany"])

export type LensId = typeof LensId.Type

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Article: Route.make("/wiki/:path", {
    params: { path: Schema.String },
    search: {
      lens: LensId.pipe(Schema.withDecodingDefaultKey(Effect.succeed("overview" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof AppRoute.Type
