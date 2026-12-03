import "./ui/theme/base-styles"
import { BrowserRuntime } from "@effect/platform-browser"
import { layer as pleatLayer } from "@pleat/ui"
import { Effect, Layer, Option } from "effect"
import { BrowserHost, BrowserRouter } from "effect/ui/html"

import { App, layer } from "./app/block"
import { Flags } from "./app/definition"
import { BrowserRoutes, urlToLocatedRoute } from "./app/route"
import { DEFAULT_LANGUAGE, detectLanguage } from "./lib/language"
import { LanguagePreferenceStore } from "./lib/language-preference"
import { Translations } from "./lib/translations"
import { ApplicationLayer } from "./services"

/** Load the language catalog before the first render, using the bundled default on failure. */
const flags = (initialUrl: string) =>
  Effect.gen(function* () {
    const { maybeLanguage } = urlToLocatedRoute(initialUrl)

    const language = yield* Option.match(maybeLanguage, {
      onSome: Effect.succeed,
      onNone: () =>
        LanguagePreferenceStore.use((store) => store.read).pipe(
          Effect.map((preference) => detectLanguage(preference, navigator.languages)),
        ),
    })

    return yield* Translations.use((translations) => translations.load(language)).pipe(
      Effect.as(Flags.make({ language, maybeUnavailableLanguage: Option.none() })),
      Effect.orElseSucceed(() =>
        Flags.make({ language: DEFAULT_LANGUAGE, maybeUnavailableLanguage: Option.some(language) }),
      ),
    )
  })

const rootElement = document.getElementById("root")

if (rootElement !== null) {
  const bootstrap = Layer.mergeAll(
    ApplicationLayer,
    BrowserRouter.layer({ routes: BrowserRoutes }),
    pleatLayer,
  )

  const services = layer.pipe(Layer.provideMerge(bootstrap))
  const initialUrl = window.location.pathname + window.location.search

  const mount = BrowserHost.mount(
    App,
    flags(initialUrl).pipe(Effect.map((flags) => ({ flags, initialUrl }))),
    rootElement,
  )

  BrowserRuntime.runMain(Layer.launch(mount.pipe(Layer.provide(services))).pipe(Effect.asVoid))
}

// Development modules are intentionally never cached.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  Effect.runFork(
    Effect.tryPromise(() => navigator.serviceWorker.register("/service-worker.js")).pipe(
      Effect.catch(() => Effect.logWarning("Offline app shell could not be installed")),
    ),
  )
}
