import { Command, Head, Query, Router, Subscription, UiSchema, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import {
  ArticleIndexItem,
  ArticleKind,
  ClaimData,
  CreateArticleInput,
  NonEmptyTrimmedString,
} from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, Effect, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

import { AppRoute } from "../routes.js"
import { ClaimsApiClientService } from "../services/api-client-service.js"
import { JazzSessionService } from "../services/jazz-session-service.js"
import {
  appButton,
  appCard,
  appDrawer,
  appText,
  borderWidth,
  breakpoint,
  chipView,
  fontSize,
  measure,
  radius,
  space,
  toneColors,
  toneStyle,
} from "../ui/index.js"

const AppNavigation = Router.navigable(AppRoute)

const pageWrapStyle = Style.make({
  maxInlineSize: measure.page,
  marginInline: "auto",
  padding: space[4],
  display: "flex",
  flexDirection: "column",
  gap: space[5],
})

const heroCardStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[3],
})

const searchRowStyle = Style.make({
  display: "flex",
  gap: space[2],
  flexWrap: "wrap",
  alignItems: "center",
})

const searchInputStyle = Style.make({
  flex: "1 1 16rem",
  paddingBlock: space[2],
  paddingInline: space[3],
  borderRadius: radius.md,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.controlBorder,
  backgroundColor: toneColors.background,
  color: toneColors.foreground,
  fontSize: fontSize.regular,
})

const quickChipsStyle = Style.make({
  display: "flex",
  flexWrap: "wrap",
  gap: space[2],
})

const gridStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "1fr",
  gap: space[3],
}).pipe(
  Style.when(breakpoint.sm, { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }),
  Style.when(breakpoint.lg, { gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }),
)

const cardLinkStyle = Style.make({
  textDecoration: "none",
  color: "inherit",
  display: "block",
})

const cardStackStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[2],
})

const formFieldStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[1],
})

const formStackStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[3],
})

const featuredPlants = [
  { label: "Gliricídia", path: "gliricidia" },
  { label: "Mandioca", path: "mandioca" },
  { label: "Banana", path: "banana" },
  { label: "Cacau", path: "cacau" },
  { label: "Feijão-guandu", path: "feijao-guandu" },
] as const

const HomeMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { value: Schema.String },
  UpdatedJazzCount: { count: Schema.Int },
  OpenedCreateDrawer: {},
  ClosedCreateDrawer: {},
  UpdatedDraftName: { value: Schema.String },
  UpdatedDraftScientific: { value: Schema.String },
  UpdatedDraftHandle: { value: Schema.String },
  SubmittedCreate: {},
  CreatedArticle: { path: Schema.String },
  FailedCreate: { message: Schema.String },
})

export class ListArticlesQuery extends Query.Service<ListArticlesQuery>()("claims/ListArticles", {
  success: Schema.Array(ArticleIndexItem),
  error: Schema.String,
  staleTime: "15 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService

      return () => api.discovery.listArticles().pipe(Effect.mapError((err) => String(err)))
    }),
  )
}

export class CreateArticleCommand extends Command.Service<CreateArticleCommand>()(
  "claims/CreateArticle",
  {
    args: {
      commonName: Schema.String,
      scientificName: Schema.String,
      handle: Schema.String,
    },
    success: HomeMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService

      return ({ commonName, scientificName, handle }) => {
        const nameOpt = Schema.decodeOption(NonEmptyTrimmedString)(commonName)

        if (Option.isNone(nameOpt)) {
          return Effect.succeed(
            HomeMessage.FailedCreate({ message: "Informe ao menos um nome popular." }),
          )
        }

        const initialClaims: Array<ClaimData> = [
          ClaimData.cases.NAME.make({
            language: "pt",
            value: nameOpt.value,
            gender: Option.none(),
          }),
        ]

        const sciOpt = Schema.decodeOption(NonEmptyTrimmedString)(scientificName)

        if (Option.isSome(sciOpt)) {
          initialClaims.push(ClaimData.cases.SCIENTIFIC_NAME.make({ value: sciOpt.value }))
        }

        return api.claims
          .createArticle({
            payload: CreateArticleInput.make({
              kind: ArticleKind.literals[0],
              legacyHandle: Schema.decodeOption(NonEmptyTrimmedString)(handle),
              initialClaims,
            }),
          })
          .pipe(
            Effect.match({
              onSuccess: (created) =>
                HomeMessage.CreatedArticle({
                  path: Option.getOrElse(
                    created.article.legacyHandle,
                    () => created.article.articleId,
                  ),
                }),
              onFailure: (err) => HomeMessage.FailedCreate({ message: String(err) }),
            }),
          )
      }
    }),
  )
}

export const HomePageLayers = [ListArticlesQuery.layer, CreateArticleCommand.layer] as const

const HomeModel = Schema.Struct({
  searchQuery: Schema.String,
  jazzArticleCount: Schema.OptionFromNullOr(Schema.Int),
  isCreateDrawerOpen: Schema.Boolean,
  isCreating: Schema.Boolean,
  draftName: Schema.String,
  draftScientific: Schema.String,
  draftHandle: Schema.String,
  createError: Schema.OptionFromNullOr(Schema.String),
})

type HomeModel = typeof HomeModel.Type

const filterArticles = (
  items: ReadonlyArray<ArticleIndexItem>,
  rawQuery: string,
): ReadonlyArray<ArticleIndexItem> => {
  const needle = rawQuery.trim().toLowerCase()

  if (needle === "") {
    return EffectArray.take(items, 60)
  }

  return EffectArray.take(
    EffectArray.filter(items, (item) => {
      const primary = Option.getOrElse(item.primaryName, () => "").toLowerCase()
      const scientific = Option.getOrElse(item.scientificName, () => "").toLowerCase()
      const handle = Option.getOrElse(item.article.legacyHandle, () => "").toLowerCase()

      return primary.includes(needle) || scientific.includes(needle) || handle.includes(needle)
    }),
    60,
  )
}

const renderPlantCard = (
  h: Html.H<typeof HomeMessage.Type>,
  item: ArticleIndexItem,
): View.Input<typeof HomeMessage.Type> => {
  const targetPath = Option.getOrElse(item.article.legacyHandle, () => item.article.articleId)

  const title = Option.getOrElse(item.primaryName, () => targetPath)

  const href = AppRoute.Article.href({ params: { path: targetPath } })

  return h.a
    .key(`plant:${item.article.articleId}`)
    .attr("href", href)
    .pipe(css(cardLinkStyle))
    .children(
      appCard(h, {
        kind: "card",
        isInteractive: true,
        children: [
          h.div.pipe(css(cardStackStyle)).children(
            appText(h, {
              element: "h3",
              appearance: "large",
              weight: "bold",
              children: [title],
            }),
            Option.isSome(item.scientificName)
              ? appText(h, {
                  element: "p",
                  appearance: "footnote",
                  italic: true,
                  isMuted: true,
                  children: [item.scientificName.value],
                })
              : undefined,
            h.div.pipe(css(quickChipsStyle)).children(
              chipView(h, {
                label: `${item.claimCount} relatos`,
                appearance: "subtle",
              }),
              Option.isSome(item.article.legacyHandle)
                ? chipView(h, {
                    label: `/${item.article.legacyHandle.value}`,
                    appearance: "tag",
                  })
                : undefined,
            ),
          ),
        ],
      }),
    )
}

const renderCreatePlantDrawer = (
  h: Html.H<typeof HomeMessage.Type>,
  model: HomeModel,
): View.Input<typeof HomeMessage.Type> =>
  appDrawer(h, {
    open: model.isCreateDrawerOpen,
    title: "Nova ficha de planta",
    subtitle: "Cria a entidade e publica as primeiras afirmações de nome.",
    onClose: () => HomeMessage.ClosedCreateDrawer(),
    children: [
      Option.isSome(model.createError)
        ? appCard(h, {
            kind: "compact",
            tone: "destructive",
            children: [
              appText(h, {
                element: "p",
                appearance: "footnote",
                children: [model.createError.value],
              }),
            ],
          })
        : undefined,
      h.form
        .pipe(css(formStackStyle))
        .on("submit", HomeMessage.SubmittedCreate(), { preventDefault: true })
        .children(
          h.div.pipe(css(formFieldStyle)).children(
            appText(h, {
              element: "label",
              appearance: "caption",
              children: ["Nome popular (PT)"],
            }),
            h.input
              .attr("type", "text")
              .attr("placeholder", "Ex.: Ora-pro-nóbis")
              .value(model.draftName)
              .pipe(css(searchInputStyle))
              .on("input", ({ value }) => HomeMessage.UpdatedDraftName({ value })),
          ),
          h.div.pipe(css(formFieldStyle)).children(
            appText(h, {
              element: "label",
              appearance: "caption",
              children: ["Nome científico (opcional)"],
            }),
            h.input
              .attr("type", "text")
              .attr("placeholder", "Ex.: Pereskia aculeata")
              .value(model.draftScientific)
              .pipe(css(searchInputStyle))
              .on("input", ({ value }) => HomeMessage.UpdatedDraftScientific({ value })),
          ),
          h.div.pipe(css(formFieldStyle)).children(
            appText(h, {
              element: "label",
              appearance: "caption",
              children: ["Slug / URL amigável (opcional)"],
            }),
            h.input
              .attr("type", "text")
              .attr("placeholder", "Ex.: ora-pro-nobis")
              .value(model.draftHandle)
              .pipe(css(searchInputStyle))
              .on("input", ({ value }) => HomeMessage.UpdatedDraftHandle({ value })),
          ),
          appButton(h, {
            type: "submit",
            mode: "solid",
            size: "md",
            disabled: model.isCreating,
            children: [model.isCreating ? "Criando…" : "Criar ficha de planta"],
          }),
        ),
    ],
  })

export const HomePage = Html.component({
  name: "HomePage",
  model: HomeModel,
  message: HomeMessage,
  queries: {
    articles: { query: ListArticlesQuery, args: () => ({}) },
  },
}).make({
  init: () => ({
    searchQuery: "",
    jazzArticleCount: Option.none(),
    isCreateDrawerOpen: false,
    isCreating: false,
    draftName: "",
    draftScientific: "",
    draftHandle: "",
    createError: Option.none(),
  }),
  subscriptions: () => [
    Subscription.make(
      "jazz-directory-count",
      Stream.unwrap(
        Effect.gen(function* () {
          const jazz = yield* JazzSessionService

          return jazz.streamDirectory.pipe(
            Stream.map((dir) => HomeMessage.UpdatedJazzCount({ count: dir.articles.length })),
          )
        }),
      ),
    ),
  ],
  update: ($, message) =>
    HomeMessage.match(message, {
      UpdatedSearch: ({ value }) => $.evolve({ searchQuery: value }),
      UpdatedJazzCount: ({ count }) => $.evolve({ jazzArticleCount: Option.some(count) }),
      OpenedCreateDrawer: () => $.evolve({ isCreateDrawerOpen: true, createError: Option.none() }),
      ClosedCreateDrawer: () => $.evolve({ isCreateDrawerOpen: false, createError: Option.none() }),
      UpdatedDraftName: ({ value }) => $.evolve({ draftName: value }),
      UpdatedDraftScientific: ({ value }) => $.evolve({ draftScientific: value }),
      UpdatedDraftHandle: ({ value }) => $.evolve({ draftHandle: value }),
      SubmittedCreate: () =>
        $.evolve({ isCreating: true, createError: Option.none() }).run(
          CreateArticleCommand.make({
            commonName: $.model.draftName,
            scientificName: $.model.draftScientific,
            handle: $.model.draftHandle,
          }),
        ),
      CreatedArticle: ({ path }) =>
        $.evolve({
          isCreateDrawerOpen: false,
          isCreating: false,
          draftName: "",
          draftScientific: "",
          draftHandle: "",
        }).run(AppNavigation.Article.push({ params: { path } }).pipe(Command.asNoop)),
      FailedCreate: ({ message: errMsg }) =>
        $.evolve({ isCreating: false, createError: Option.some(errMsg) }),
    }),
  head: () => [Head.title("Plantas & Lentes")],
  view: (h, model) =>
    h.section.pipe(css(pageWrapStyle, toneStyle("neutral"))).children(
      appCard(h, {
        kind: "panel",
        tone: "primary",
        children: [
          h.div.pipe(css(heroCardStyle)).children(
            appText(h, {
              element: "h1",
              appearance: "xxl",
              weight: "bold",
              children: ["Enciclopédia Agroecológica por Afirmações"],
            }),
            appText(h, {
              element: "p",
              appearance: "regular",
              isMuted: true,
              children: [
                "Sem uma única verdade canônica: cada planta nasce de uma sopa de afirmações da comunidade + observações de Wikidata, GBIF e Syntropedia, projetadas localmente pela lente de quem lê.",
              ],
            }),
            h.div.pipe(css(searchRowStyle)).children(
              h.input
                .attr("type", "search")
                .attr("aria-label", "Buscar plantas por nome popular, científico ou slug")
                .attr("placeholder", "Buscar plantas (ex.: Gliricídia, Mandioca, Fabaceae)…")
                .value(model.searchQuery)
                .pipe(css(searchInputStyle))
                .on("input", ({ value }) => HomeMessage.UpdatedSearch({ value })),
              appButton(h, {
                mode: "solid",
                tone: "accent",
                size: "md",
                onClick: () => HomeMessage.OpenedCreateDrawer(),
                children: ["+ Nova planta"],
              }),
            ),
            h.div.pipe(css(quickChipsStyle)).children(
              ...EffectArray.map(featuredPlants, (plant) =>
                h.a
                  .key(`featured:${plant.path}`)
                  .attr("href", AppRoute.Article.href({ params: { path: plant.path } }))
                  .pipe(css(cardLinkStyle))
                  .children(chipView(h, { label: plant.label, appearance: "accent" })),
              ),
              Option.isSome(model.jazzArticleCount)
                ? chipView(h, {
                    label: `${model.jazzArticleCount.value} plantas no Jazz local`,
                    appearance: "subtle",
                  })
                : undefined,
            ),
          ),
        ],
      }),
      AsyncResult.match(h.queries.articles, {
        onInitial: () =>
          appText(h, {
            element: "p",
            appearance: "regular",
            isMuted: true,
            children: ["Carregando catálogo de plantas…"],
          }),
        onFailure: ({ cause }) =>
          appCard(h, {
            kind: "card",
            tone: "destructive",
            children: [
              appText(h, {
                element: "p",
                appearance: "regular",
                children: [`Não foi possível carregar o índice de plantas: ${String(cause)}`],
              }),
            ],
          }),
        onSuccess: ({ value: articles }) => {
          const visible = filterArticles(articles, model.searchQuery)

          return h.div.pipe(css(cardStackStyle)).children(
            appText(h, {
              element: "p",
              appearance: "footnote",
              isMuted: true,
              children: [`Exibindo ${visible.length} de ${articles.length} plantas registradas.`],
            }),
            h.div
              .pipe(css(gridStyle))
              .children(...EffectArray.map(visible, (item) => renderPlantCard(h, item))),
          )
        },
      }),
      renderCreatePlantDrawer(h, model),
    ),
})
