import {
  ArticlePathTarget,
  ClaimAdded,
  ClaimType,
  CreateClaimInput,
  ExternalDataObserved,
  NonEmptyTrimmedString,
  ProfileRecord,
  SlowPropertyTelemetryInput,
  SupportedLanguage,
  WikiArticleId,
  extractPhotos,
} from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import {
  Array as EffectArray,
  Duration,
  Effect,
  HashMap,
  Option,
  Result,
  Schema,
  Stream,
} from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Head, Query, Router, Subscription, UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"

import {
  ClaimDraft,
  buildClaimPayloadFromDraft,
  defaultEnumForClaimType,
  initialClaimDraft,
  renderAddClaimDrawer,
} from "../components/add-claim-drawer.js"
import { buildLenses, buildPropertyRegistry, findLensDefinition } from "../lenses/definitions.js"
import type { PropertyDefinition, PropertyRenderPayload } from "../lenses/types.js"
import { AppRoute, LensId } from "../routes.js"
import { ClaimsApiClientService } from "../services/api-client-service.js"
import { type ArticleDataBundle, JazzSessionService } from "../services/jazz-session-service.js"
import { streamLensProperties } from "../services/lens-runner.js"
import {
  appButton,
  appCard,
  appDrawer,
  appText,
  breakpoint,
  chipView,
  photoCarousel,
  loadingPropertySkeleton,
  measure,
  radius,
  space,
  tabStrip,
  toneColors,
  toneStyle,
  tones,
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

const topActionRowStyle = Style.make({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[2],
  flexWrap: "wrap",
})

const headerCardButtonStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[3],
  inlineSize: "100%",
  textAlign: "start",
  cursor: "pointer",
  paddingBlock: space[5],
  paddingInline: space[4],
  borderRadius: radius.lg,
  borderWidth: 0,
  backgroundColor: toneColors.backgroundCard,
})

const mainPhotoStyle = Style.make({
  inlineSize: space[12],
  blockSize: space[12],
  objectFit: "cover",
  borderRadius: radius.lg,
})

const lensPickerStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[2],
})

const chipsRowStyle = Style.make({
  display: "flex",
  flexWrap: "wrap",
  gap: space[2],
})

const sectionStackStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[3],
})

const sectionCardStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[4],
  padding: space[4],
  borderRadius: radius.lg,
  backgroundColor: toneColors.backgroundCard,
})

const propertiesGridStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "1fr",
  gap: space[4],
}).pipe(Style.when(breakpoint.md, { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }))

const backLinkStyle = Style.make({
  color: toneColors.link,
  textDecoration: "underline",
})

const EvaluatedCellRecord = Schema.Struct({
  propertyId: Schema.String,
  isReady: Schema.Boolean,
  elapsedMs: Schema.Finite,
})

type EvaluatedCellRecord = typeof EvaluatedCellRecord.Type

const ArticleMessage = UiSchema.TaggedEnum({
  ReceivedBundle: {
    claims: Schema.Array(ClaimAdded),
    observations: Schema.Array(ExternalDataObserved),
    profiles: Schema.Array(ProfileRecord),
  },
  ReceivedLensCells: {
    cells: Schema.Array(EvaluatedCellRecord),
  },
  SelectedLens: { lens: LensId },
  OpenedHeaderDrawer: {},
  ClosedHeaderDrawer: {},
  InspectedProperty: { propertyId: Schema.String },
  ClosedPropertySheet: {},
  OpenedAddClaim: { claimType: ClaimType },
  ClosedAddClaim: {},
  UpdatedDraftType: { value: Schema.String },
  UpdatedDraftLanguage: { value: SupportedLanguage },
  UpdatedDraftText: { value: Schema.String },
  UpdatedDraftEnum: { value: Schema.String },
  UpdatedDraftMin: { value: Schema.String },
  UpdatedDraftMax: { value: Schema.String },
  UpdatedDraftContext: { value: Schema.String },
  UpdatedDraftNote: { value: Schema.String },
  SubmittedClaim: {},
  SucceededClaim: {},
  FailedClaim: { message: Schema.String },
  ClickedExternalFetch: {},
  FinishedExternalFetch: { notice: Schema.String },
})

type ArticleMsg = typeof ArticleMessage.Type

const articlePropertyRegistry = buildPropertyRegistry<ArticleMsg>()

const articleLenses = buildLenses<ArticleMsg>()

export class ResolveArticlePathQuery extends Query.Service<ResolveArticlePathQuery>()(
  "claims/ResolveArticlePath",
  {
    args: { path: Schema.String },
    success: ArticlePathTarget,
    error: Schema.String,
    staleTime: "30 seconds",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService

      return ({ path }) => {
        const pathOpt = Schema.decodeOption(NonEmptyTrimmedString)(path)

        if (Option.isNone(pathOpt)) {
          return Effect.fail("Caminho de artigo inválido.")
        }

        return api.discovery
          .resolveArticlePath({ params: { path: pathOpt.value } })
          .pipe(Effect.mapError((err) => String(err)))
      }
    }),
  )
}

export class SubmitClaimCommand extends Command.Service<SubmitClaimCommand>()(
  "claims/SubmitClaim",
  {
    args: {
      articleId: WikiArticleId,
      draft: ClaimDraft,
      currentClaims: Schema.Array(ClaimAdded),
    },
    success: ArticleMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService

      return ({ articleId, draft, currentClaims }) => {
        const built = buildClaimPayloadFromDraft({ draft, currentClaims })

        if (Option.isNone(built)) {
          return Effect.succeed(
            ArticleMessage.FailedClaim({
              message: "Preencha um valor válido para o tipo de afirmação escolhido.",
            }),
          )
        }

        return api.claims
          .createClaim({
            payload: CreateClaimInput.make({
              articleId,
              data: built.value.data,
              context: built.value.context,
              note: built.value.note,
            }),
          })
          .pipe(
            Effect.match({
              onSuccess: () => ArticleMessage.SucceededClaim(),
              onFailure: (err) => ArticleMessage.FailedClaim({ message: String(err) }),
            }),
          )
      }
    }),
  )
}

export class TriggerExternalFetchCommand extends Command.Service<TriggerExternalFetchCommand>()(
  "claims/TriggerExternalFetch",
  {
    args: { articleId: WikiArticleId },
    success: ArticleMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService

      return ({ articleId }) =>
        api.discovery.triggerExternalDataFetch({ params: { articleId } }).pipe(
          Effect.match({
            onSuccess: (res) =>
              ArticleMessage.FinishedExternalFetch({
                notice: `Fontes externas atualizadas (${res.observations.length} observações).`,
              }),
            onFailure: (err) =>
              ArticleMessage.FinishedExternalFetch({
                notice: `Falha ao atualizar fontes externas: ${String(err)}`,
              }),
          }),
        )
    }),
  )
}

export const ArticlePageLayers = [
  ResolveArticlePathQuery.layer,
  SubmitClaimCommand.layer,
  TriggerExternalFetchCommand.layer,
] as const

const ArticleModel = Schema.Struct({
  claims: Schema.Array(ClaimAdded),
  observations: Schema.Array(ExternalDataObserved),
  profiles: Schema.Array(ProfileRecord),
  hasBundleLoaded: Schema.Boolean,
  evaluatedCells: Schema.Array(EvaluatedCellRecord),
  isHeaderDrawerOpen: Schema.Boolean,
  inspectedPropertyId: Schema.OptionFromNullOr(Schema.String),
  isAddClaimOpen: Schema.Boolean,
  isSubmittingClaim: Schema.Boolean,
  claimDraft: ClaimDraft,
  claimError: Schema.OptionFromNullOr(Schema.String),
  isFetchingExternal: Schema.Boolean,
  externalNotice: Schema.OptionFromNullOr(Schema.String),
})

type ArticleModel = typeof ArticleModel.Type

const buildBundleFromModel = (
  articleId: WikiArticleId,
  model: ArticleModel,
): ArticleDataBundle => ({
  articleId,
  claims: model.claims,
  observations: model.observations,
  profilesById: HashMap.fromIterable(
    EffectArray.map(model.profiles, (profile) => [profile.profileId, profile] as const),
  ),
})

const collectLensPropertyDefs = (lensId: LensId): ReadonlyArray<PropertyDefinition<ArticleMsg>> => {
  const lens = findLensDefinition(articleLenses, lensId)

  const propertyIds = EffectArray.dedupe(
    EffectArray.flatMap(lens.sections, (section) => section.propertyIds),
  )

  return EffectArray.filterMap(propertyIds, (id) =>
    Option.match(HashMap.get(articlePropertyRegistry, id), {
      onNone: () => Result.failVoid,
      onSome: Result.succeed,
    }),
  )
}

const projectPayload = (
  propDef: PropertyDefinition<ArticleMsg>,
  bundle: ArticleDataBundle,
): PropertyRenderPayload<ArticleMsg> => propDef.project(bundle)

const renderLensHeaderCard = (params: {
  readonly h: Html.H<ArticleMsg>
  readonly bundle: ArticleDataBundle
  readonly lensId: LensId
  readonly isDrawerOpen: boolean
}): ReadonlyArray<View.Input<ArticleMsg>> => {
  const lens = findLensDefinition(articleLenses, params.lensId)

  const header = lens.buildHeader(params.bundle)

  return [
    params.h.button
      .attr("type", "button")
      .attr("aria-label", `${header.eyebrow} · toque para detalhes`)
      .pipe(css(headerCardButtonStyle))
      .on("click", () => ArticleMessage.OpenedHeaderDrawer())
      .children(
        Option.match(
          EffectArray.head(extractPhotos(params.bundle.claims, params.bundle.observations)),
          {
            onNone: () => undefined,
            onSome: (photo) =>
              params.h.img.attr("src", photo.url).attr("alt", "").pipe(css(mainPhotoStyle)),
          },
        ),
        appText(params.h, {
          element: "h1",
          appearance: "xxl",
          weight: "semibold",
          italic: params.lensId === "botany",
          styles: [Style.make({ color: tones.secondary.emphasis })],
          children: [header.title],
        }),
        appText(params.h, {
          element: "p",
          appearance: "large",
          italic: params.lensId !== "botany",
          styles: [Style.make({ color: tones.neutral.shade[700] })],
          children: [header.subtitle],
        }),
        params.h.div.pipe(css(chipsRowStyle)).children(
          ...EffectArray.map(header.chips, (chip) =>
            chipView(params.h, {
              label: chip.label,
              appearance: chip.appearance,
            }),
          ),
        ),
      ),
    appDrawer(params.h, {
      open: params.isDrawerOpen,
      title: header.drawerTitle,
      subtitle: header.drawerSubtitle,
      onClose: () => ArticleMessage.ClosedHeaderDrawer(),
      children: header.renderDrawerBody(params.h),
    }),
  ]
}

const featuredPhotoLimit = 6

const renderFeaturedPhotos = (
  h: Html.H<ArticleMsg>,
  bundle: ArticleDataBundle,
): View.Input<ArticleMsg> => {
  const photos = EffectArray.take(
    extractPhotos(bundle.claims, bundle.observations),
    featuredPhotoLimit,
  )

  return EffectArray.isReadonlyArrayNonEmpty(photos) ? photoCarousel(h, { photos }) : undefined
}

const renderLensSections = (params: {
  readonly h: Html.H<ArticleMsg>
  readonly bundle: ArticleDataBundle
  readonly lensId: LensId
  readonly cellsById: HashMap.HashMap<string, EvaluatedCellRecord>
}): ReadonlyArray<View.Input<ArticleMsg>> => {
  const lens = findLensDefinition(articleLenses, params.lensId)

  return EffectArray.map(lens.sections, (section) =>
    params.h.section
      .key(`sec:${lens.id}:${section.id}`)
      .pipe(css(sectionCardStyle))
      .children(
        appText(params.h, {
          element: "h2",
          appearance: "xl",
          weight: "medium",
          styles: [Style.make({ color: tones.secondary.emphasis })],
          children: [section.title],
        }),
        params.h.div.pipe(css(propertiesGridStyle)).children(
          ...EffectArray.filterMap(section.propertyIds, (propId) =>
            Option.match(HashMap.get(articlePropertyRegistry, propId), {
              onNone: () => Result.failVoid,
              onSome: (propDef) => {
                const cellOpt = HashMap.get(params.cellsById, propId)

                const isReady = Option.match(cellOpt, {
                  onNone: () => true,
                  onSome: (cell) => cell.isReady,
                })

                if (!isReady) {
                  return Result.succeed(loadingPropertySkeleton(params.h, { label: propDef.title }))
                }

                const payload = projectPayload(propDef, params.bundle)

                return Result.succeed(
                  payload.renderOverview(params.h, () =>
                    ArticleMessage.InspectedProperty({ propertyId: propId }),
                  ),
                )
              },
            }),
          ),
        ),
      ),
  )
}

const renderPropertyAttributionSheet = (params: {
  readonly h: Html.H<ArticleMsg>
  readonly bundle: ArticleDataBundle
  readonly inspectedId: Option.Option<string>
}): View.Input<ArticleMsg> =>
  Option.match(params.inspectedId, {
    onNone: () => undefined,
    onSome: (propId) =>
      Option.match(HashMap.get(articlePropertyRegistry, propId), {
        onNone: () => undefined,
        onSome: (propDef) => {
          const payload = projectPayload(propDef, params.bundle)

          return appDrawer(params.h, {
            open: true,
            title: payload.title,
            subtitle: `${payload.sourceCount} registros compondo esta propriedade`,
            onClose: () => ArticleMessage.ClosedPropertySheet(),
            children: [
              payload.renderSheet(params.h, (claimType) =>
                ArticleMessage.OpenedAddClaim({ claimType }),
              ),
            ],
          })
        },
      }),
  })

export const ArticlePage = Html.component({
  name: "ArticlePage",
  props: Schema.Struct({
    path: Schema.String,
    lens: LensId,
  }),
  model: ArticleModel,
  message: ArticleMessage,
  queries: {
    target: {
      query: ResolveArticlePathQuery,
      args: ({ props }) => ({ path: props.path }),
    },
  },
}).make({
  init: () => ({
    claims: [],
    observations: [],
    profiles: [],
    hasBundleLoaded: false,
    evaluatedCells: [],
    isHeaderDrawerOpen: false,
    inspectedPropertyId: Option.none(),
    isAddClaimOpen: false,
    isSubmittingClaim: false,
    claimDraft: initialClaimDraft(),
    claimError: Option.none(),
    isFetchingExternal: false,
    externalNotice: Option.none(),
  }),
  subscriptions: ({ model, props, queries }) => {
    const resolvedId = AsyncResult.isSuccess(queries.target)
      ? Option.some(queries.target.value.articleId)
      : Option.none<WikiArticleId>()

    return Option.match(resolvedId, {
      onNone: () => [],
      onSome: (articleId) => {
        const bundle = buildBundleFromModel(articleId, model)

        const propDefs = collectLensPropertyDefs(props.lens)

        return [
          Subscription.make("jazz-article-bundle", articleId, (id) =>
            Stream.unwrap(
              Effect.gen(function* () {
                const jazz = yield* JazzSessionService

                return jazz.streamArticleBundle(id).pipe(
                  Stream.map((liveBundle) =>
                    ArticleMessage.ReceivedBundle({
                      claims: liveBundle.claims,
                      observations: liveBundle.observations,
                      profiles: EffectArray.fromIterable(HashMap.values(liveBundle.profilesById)),
                    }),
                  ),
                )
              }),
            ),
          ),
          Subscription.make(
            "lens-property-stream",
            [articleId, props.lens, model.claims.length, model.observations.length],
            () =>
              Stream.unwrap(
                Effect.gen(function* () {
                  const api = yield* ClaimsApiClientService

                  return streamLensProperties({
                    articleId,
                    lensId: props.lens,
                    tasks: EffectArray.map(propDefs, (propDef) => ({
                      propertyId: propDef.id,
                      run: propDef.evaluate(bundle).pipe(Effect.as(propDef.id)),
                    })),
                    concurrency: 6,
                    initialBatchWindow: Duration.seconds(1),
                    slowThreshold: Duration.seconds(10),
                    onSlowProperty: (report) =>
                      Effect.ignore(
                        api.discovery.reportSlowProperty({
                          payload: SlowPropertyTelemetryInput.make({
                            articleId: report.articleId,
                            lensId: Schema.decodeSync(NonEmptyTrimmedString)(report.lensId),
                            propertyId: Schema.decodeSync(NonEmptyTrimmedString)(report.propertyId),
                            elapsedMs: report.elapsedMs,
                          }),
                        }),
                      ),
                  }).pipe(
                    Stream.map((snapshot) =>
                      ArticleMessage.ReceivedLensCells({
                        cells: EffectArray.map(snapshot, (item) =>
                          Option.match(item.state, {
                            onNone: () => ({
                              propertyId: item.propertyId,
                              isReady: false,
                              elapsedMs: 0,
                            }),
                            onSome: (ready) => ({
                              propertyId: item.propertyId,
                              isReady: true,
                              elapsedMs: ready.elapsedMs,
                            }),
                          }),
                        ),
                      }),
                    ),
                  )
                }),
              ),
          ),
        ]
      },
    })
  },
  update: ($, message) =>
    ArticleMessage.match(message, {
      ReceivedBundle: ({ claims, observations, profiles }) =>
        $.evolve({
          claims,
          observations,
          profiles,
          hasBundleLoaded: true,
        }),
      ReceivedLensCells: ({ cells }) => $.evolve({ evaluatedCells: cells }),
      SelectedLens: ({ lens }) =>
        $.run(
          AppNavigation.Article.replace({
            params: { path: $.props.path },
            search: { lens },
          }).pipe(Command.asNoop),
        ),
      OpenedHeaderDrawer: () => $.evolve({ isHeaderDrawerOpen: true }),
      ClosedHeaderDrawer: () => $.evolve({ isHeaderDrawerOpen: false }),
      InspectedProperty: ({ propertyId }) =>
        $.evolve({ inspectedPropertyId: Option.some(propertyId) }),
      ClosedPropertySheet: () => $.evolve({ inspectedPropertyId: Option.none() }),
      OpenedAddClaim: ({ claimType }) =>
        $.evolve({
          inspectedPropertyId: Option.none(),
          isAddClaimOpen: true,
          claimError: Option.none(),
          claimDraft: initialClaimDraft(claimType, $.model.claims),
        }),
      ClosedAddClaim: () => $.evolve({ isAddClaimOpen: false, claimError: Option.none() }),
      UpdatedDraftType: ({ value }) =>
        $.evolve({
          claimDraft: {
            ...$.model.claimDraft,
            claimType: value,
            enumValue: defaultEnumForClaimType(value),
          },
        }),
      UpdatedDraftLanguage: ({ value }) =>
        $.evolve({ claimDraft: { ...$.model.claimDraft, language: value } }),
      UpdatedDraftText: ({ value }) =>
        $.evolve({ claimDraft: { ...$.model.claimDraft, textValue: value } }),
      UpdatedDraftEnum: ({ value }) =>
        $.evolve({ claimDraft: { ...$.model.claimDraft, enumValue: value } }),
      UpdatedDraftMin: ({ value }) =>
        $.evolve({ claimDraft: { ...$.model.claimDraft, minValue: value } }),
      UpdatedDraftMax: ({ value }) =>
        $.evolve({ claimDraft: { ...$.model.claimDraft, maxValue: value } }),
      UpdatedDraftContext: ({ value }) =>
        $.evolve({ claimDraft: { ...$.model.claimDraft, contextText: value } }),
      UpdatedDraftNote: ({ value }) =>
        $.evolve({ claimDraft: { ...$.model.claimDraft, noteText: value } }),
      SubmittedClaim: () => {
        const targetResult = $.queries.target

        if (!AsyncResult.isSuccess(targetResult)) {
          return $.evolve({
            claimError: Option.some("Artigo ainda não resolvido."),
          })
        }

        const resolvedTarget = targetResult.value

        return $.evolve({ isSubmittingClaim: true, claimError: Option.none() }).run(
          SubmitClaimCommand.make({
            articleId: resolvedTarget.articleId,
            draft: $.model.claimDraft,
            currentClaims: $.model.claims,
          }),
        )
      },
      SucceededClaim: () =>
        $.evolve({
          isSubmittingClaim: false,
          isAddClaimOpen: false,
          claimError: Option.none(),
        }),
      FailedClaim: ({ message: errMsg }) =>
        $.evolve({
          isSubmittingClaim: false,
          claimError: Option.some(errMsg),
        }),
      ClickedExternalFetch: () => {
        const targetResult = $.queries.target

        if (!AsyncResult.isSuccess(targetResult)) {
          return $.model
        }

        const resolvedTarget = targetResult.value

        return $.evolve({
          isFetchingExternal: true,
          externalNotice: Option.none(),
        }).run(
          TriggerExternalFetchCommand.make({
            articleId: resolvedTarget.articleId,
          }),
        )
      },
      FinishedExternalFetch: ({ notice }) =>
        $.evolve({
          isFetchingExternal: false,
          externalNotice: Option.some(notice),
        }),
    }),
  head: ({ props }) => [Head.title(`Planta · ${props.path}`)],
  view: (h, model) =>
    h.article.pipe(css(pageWrapStyle, toneStyle("neutral"))).children(
      h.div.pipe(css(topActionRowStyle)).children(
        h.a
          .attr("href", AppRoute.Home.href())
          .pipe(css(backLinkStyle))
          .children(
            appText(h, {
              element: "span",
              appearance: "footnote",
              children: ["← Voltar ao catálogo"],
            }),
          ),
        h.div.pipe(css(chipsRowStyle)).children(
          appButton(h, {
            mode: "outline",
            size: "sm",
            disabled: model.isFetchingExternal,
            onClick: () => ArticleMessage.ClickedExternalFetch(),
            children: [
              model.isFetchingExternal ? "Sincronizando fontes…" : "Atualizar Wikidata / GBIF",
            ],
          }),
          appButton(h, {
            mode: "solid",
            tone: "accent",
            size: "sm",
            onClick: () => ArticleMessage.OpenedAddClaim({ claimType: "PRUNING_RESPONSE" }),
            children: ["+ Adicionar afirmação"],
          }),
        ),
      ),
      Option.isSome(model.externalNotice)
        ? appCard(h, {
            kind: "compact",
            tone: "accent",
            children: [
              appText(h, {
                element: "p",
                appearance: "footnote",
                children: [model.externalNotice.value],
              }),
            ],
          })
        : undefined,
      AsyncResult.match(h.queries.target, {
        onInitial: () =>
          appText(h, {
            element: "p",
            appearance: "regular",
            isMuted: true,
            children: ["Resolvendo endereço da planta…"],
          }),
        onFailure: ({ cause }) =>
          appCard(h, {
            kind: "panel",
            tone: "destructive",
            children: [
              appText(h, {
                element: "h1",
                appearance: "xl",
                weight: "bold",
                children: ["Planta não encontrada"],
              }),
              appText(h, {
                element: "p",
                appearance: "regular",
                children: [String(cause)],
              }),
            ],
          }),
        onSuccess: ({ value: target }) => {
          const bundle = buildBundleFromModel(target.articleId, model)

          const cellsById = HashMap.fromIterable(
            EffectArray.map(model.evaluatedCells, (cell) => [cell.propertyId, cell] as const),
          )

          return h.div.pipe(css(sectionStackStyle)).children(
            ...renderLensHeaderCard({
              h,
              bundle,
              lensId: h.props.lens,
              isDrawerOpen: model.isHeaderDrawerOpen,
            }),
            h.div.pipe(css(lensPickerStyle)).children(
              appText(h, {
                element: "span",
                appearance: "regular",
                weight: "semibold",
                children: ["Lente"],
              }),
              tabStrip(h, {
                activeId: h.props.lens,
                options: EffectArray.map(articleLenses, (lens) => ({
                  id: lens.id,
                  label: lens.label,
                })),
                onSelect: (lens) => ArticleMessage.SelectedLens({ lens }),
              }),
            ),
            renderFeaturedPhotos(h, bundle),
            ...renderLensSections({
              h,
              bundle,
              lensId: h.props.lens,
              cellsById,
            }),
            renderPropertyAttributionSheet({
              h,
              bundle,
              inspectedId: model.inspectedPropertyId,
            }),
            renderAddClaimDrawer(h, {
              open: model.isAddClaimOpen,
              draft: model.claimDraft,
              submitting: model.isSubmittingClaim,
              errorText: model.claimError,
              onClose: () => ArticleMessage.ClosedAddClaim(),
              onChangeType: (value) => ArticleMessage.UpdatedDraftType({ value }),
              onChangeLanguage: (value) => ArticleMessage.UpdatedDraftLanguage({ value }),
              onChangeText: (value) => ArticleMessage.UpdatedDraftText({ value }),
              onChangeEnum: (value) => ArticleMessage.UpdatedDraftEnum({ value }),
              onChangeMin: (value) => ArticleMessage.UpdatedDraftMin({ value }),
              onChangeMax: (value) => ArticleMessage.UpdatedDraftMax({ value }),
              onChangeContext: (value) => ArticleMessage.UpdatedDraftContext({ value }),
              onChangeNote: (value) => ArticleMessage.UpdatedDraftNote({ value }),
              onSubmit: () => ArticleMessage.SubmittedClaim(),
            }),
          )
        },
      }),
    ),
})
