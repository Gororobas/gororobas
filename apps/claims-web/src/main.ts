import "./ui/theme/index.js"
import "./ui/theme/base-styles.js"
import { BrowserRuntime } from "@effect/platform-browser"
import { Router } from "@effect/ui"
import { BrowserHost, BrowserRouter } from "@effect/ui/html"
import { layer as pleatLayer } from "@pleat/ui"
import { Effect, Layer, Option } from "effect"

import { App } from "./app.js"
import { AppHeaderLayers } from "./components/app-header.js"
import { ArticlePageLayers } from "./pages/article-page.js"
import { HomePageLayers } from "./pages/home-page.js"
import { AppRoute } from "./routes.js"
import { ClaimsApiClientService } from "./services/api-client-service.js"
import { JazzSessionService } from "./services/jazz-session-service.js"

const baseServicesLayer = Layer.mergeAll(
  ClaimsApiClientService.layer,
  JazzSessionService.layer,
  BrowserRouter.layer({ routes: AppRoute }),
  pleatLayer,
)

const featureLayers = Layer.mergeAll(
  ...AppHeaderLayers,
  ...HomePageLayers,
  ...ArticlePageLayers,
).pipe(Layer.provideMerge(baseServicesLayer))

const rootElement = Option.fromNullishOr(document.getElementById("app"))

if (Option.isSome(rootElement)) {
  const mountLayer = BrowserHost.mount(App, Router.props(AppRoute), rootElement.value).pipe(
    Layer.provide(featureLayers),
  )

  BrowserRuntime.runMain(Layer.launch(mountLayer).pipe(Effect.asVoid))
}
