import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { WikiArticleId } from "@gororobas/domain/common/ids"
import { msg } from "@lingui/core/macro"
import { Layer } from "effect"
import { Effect, Match, Option, Record, Result, Schema, Stream } from "effect"
import { UiSchema } from "effect/ui"
import { Subscription } from "effect/ui"
import { UiStruct } from "effect/ui"
import { Html } from "effect/ui/html"

import { GororobasApiClient } from "../../api-client"
import { observationLogUrl } from "../../app/route"
import { translatorFor } from "../../lib/translations"
import { AppText } from "../../ui/app-text"

const DebugData = Schema.Record(Schema.String, Schema.Json)

const Model = Schema.Struct({
  wikiArticleId: WikiArticleId,
  maybeData: Schema.Option(DebugData),
  status: Schema.Union([
    Schema.TaggedStruct("Loading", {}),
    Schema.TaggedStruct("Loaded", {}),
    Schema.TaggedStruct("Failed", { error: Schema.String }),
  ]),
  reloadCount: Schema.Int,
})

const Message = UiSchema.TaggedEnum({
  CompletedLoad: { data: DebugData },
  FailedLoad: { error: Schema.String },
  ClickedReload: {},
})

export const WikiArticleDebugDefinition = Html.component({
  name: "WikiArticleDebug",
  props: Schema.Struct({ wikiArticleId: WikiArticleId, language: SupportedLanguage }),
  model: Model,
  message: Message,
  restore: false,
})

const WikiArticleDebugComposition = WikiArticleDebugDefinition

const init = WikiArticleDebugComposition.init(($) => {
  const { wikiArticleId } = $.props

  return {
    wikiArticleId,
    maybeData: Option.none(),
    status: { _tag: "Loading" },
    reloadCount: 0,
  }
})

const update = WikiArticleDebugComposition.update({
  CompletedLoad: ($, message) => {
    const model = $.model
    const { data } = message

    return $.set(
      UiStruct.evolve(model, {
        maybeData: () => Option.some(data),
        status: () => ({ _tag: "Loaded" }),
      }),
    )
  },
  FailedLoad: ($, message) => {
    const model = $.model
    const { error } = message
    return $.set(UiStruct.evolve(model, { status: () => ({ _tag: "Failed", error }) }))
  },
  ClickedReload: ($) => {
    const model = $.model

    return $.set(
      UiStruct.evolve(model, {
        status: () => ({ _tag: "Loading" }),
        reloadCount: (count) => count + 1,
      }),
    )
  },
})

const subscriptions = WikiArticleDebugDefinition.subscriptions(({ model }) => [
  (() => {
    const dependencies = {
      wikiArticleId: model.wikiArticleId,
      reloadCount: model.reloadCount,
    }

    return Subscription.make(
      "LoadWikiArticleDebug",
      [dependencies.wikiArticleId, dependencies.reloadCount],
      () =>
        Stream.unwrap(
          Effect.gen(function* () {
            const api = yield* GororobasApiClient
            const { wikiArticleId } = dependencies

            return Stream.fromEffect(
              api.wiki.getWikiArticleDebug({ params: { wikiArticleId } }).pipe(
                Effect.mapError(String),
                Effect.result,
                Effect.map(
                  Result.match({
                    onSuccess: (data) => Message.CompletedLoad({ data }),
                    onFailure: (error) => Message.FailedLoad({ error }),
                  }),
                ),
              ),
            )
          }),
        ),
    )
  })(),
])

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json, { space: 2 }))

/** Local development view: contributor data, revisions, provider observations and stored projections. */
const view = WikiArticleDebugComposition.view((h, model) => {
  const { language } = h.props

  const i18n = translatorFor(language)
  const { status } = model

  return h.main(
    [],
    [
      AppText.view(
        { element: "h1", attributes: {}, children: [i18n._(msg`Article debugging`)] },
        h,
      ),
      AppText.view({ element: "p", attributes: {}, children: [model.wikiArticleId] }, h),
      h.button
        .attr("type", "button")
        .on("click", Message.ClickedReload())
        .children(i18n._(msg`Reload`)),
      AppText.view(
        {
          element: "p",
          children: [
            h.a
              .attr(
                "href",
                observationLogUrl(language, { wikiArticleId: Option.some(model.wikiArticleId) }),
              )
              .children(i18n._(msg`External data observations for this article`)),
          ],
        },
        h,
      ),
      AppText.view(
        {
          element: "p",
          attributes: { role: "status" },
          children: [
            Match.value(status).pipe(
              Match.tagsExhaustive({
                Loading: () => i18n._(msg`Loading the article's data…`),
                Loaded: () => i18n._(msg`Article data loaded`),
                Failed: ({ error }) => i18n._(msg`Couldn't load: ${error}`),
              }),
            ),
          ],
        },
        h,
      ),
      ...Option.match(model.maybeData, {
        onNone: () => [],
        onSome: (data) =>
          Record.toEntries(data).map(([name, value]) =>
            h.details.key(name).children(h.summary([], [name]), h.pre([], [encodeJson(value)])),
          ),
      }),
    ],
  )
})

export const WikiArticleDebug = WikiArticleDebugDefinition.make({
  init,
  update,
  view,
  subscriptions,
})

export const layer = Layer.empty
