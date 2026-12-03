import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Schema } from "effect"
import { Command, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"

import { AppHeader } from "./components/app-header.js"
import { ArticlePage } from "./pages/article-page.js"
import { HomePage } from "./pages/home-page.js"
import { AppRoute } from "./routes.js"
import {
  appButton,
  appCard,
  appText,
  bottomNavigation,
  measure,
  space,
  toneStyle,
} from "./ui/index.js"

const AppNavigation = Router.navigable(AppRoute)

const shellStyle = Style.make({
  minBlockSize: "100dvh",
  paddingBlockEnd: space[12],
  display: "flex",
  flexDirection: "column",
})

const notFoundWrapStyle = Style.make({
  maxInlineSize: measure.form,
  marginInline: "auto",
  padding: space[6],
})

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedGoHome: {},
})

export const App = Html.component({
  name: "ClaimsWikiApp",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage,
}).make({
  init: ($) => ({ route: $.props.route }),
  update: ($, message) =>
    AppMessage.match(message, {
      ChangedRoute: ({ route }) => ({ route }),
      ClickedGoHome: () => $.run(AppNavigation.Home.push().pipe(Command.asNoop)),
    }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: () => [Head.titleTemplate((title) => `${title} · Gororobas Claims`), HtmlHead.lang("pt")],
  view: (h, { route }) =>
    h.div.pipe(css(shellStyle, toneStyle("neutral"))).children(
      AppHeader(h, { key: "app-header" }),
      h.main.children(
        AppRoute.match(route, {
          Home: (homeRoute) => HomePage(h, { key: AppRoute.printPath(homeRoute) }),
          Article: (articleRoute) =>
            ArticlePage(h, {
              key: AppRoute.printPath(articleRoute),
              props: {
                path: articleRoute.params.path,
                lens: articleRoute.search.lens,
              },
            }),
          NotFound: () =>
            h.section.pipe(css(notFoundWrapStyle)).children(
              appCard(h, {
                kind: "panel",
                children: [
                  appText(h, {
                    element: "h1",
                    appearance: "xl",
                    weight: "bold",
                    children: ["Página não encontrada"],
                  }),
                  appButton(h, {
                    mode: "solid",
                    size: "md",
                    onClick: () => AppMessage.ClickedGoHome(),
                    children: ["Voltar para o catálogo"],
                  }),
                ],
              }),
            ),
        }),
      ),
      bottomNavigation(h, {
        items: [
          {
            label: "Enciclopédia",
            href: AppRoute.Home.href(),
            isCurrent: AppRoute.match(route, {
              Home: () => true,
              Article: () => true,
              NotFound: () => false,
            }),
          },
        ],
      }),
    ),
})
