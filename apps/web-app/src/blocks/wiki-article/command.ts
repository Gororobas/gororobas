import { BookmarkState, SupportedLanguage } from "@gororobas/domain/common/enums"
import { WikiArticleId } from "@gororobas/domain/common/ids"
import { WikiArticleLookup } from "@gororobas/domain/wiki/domain"
import { Effect, Function, Layer, Option, Schema } from "effect"
import { Command } from "effect/ui"

import { GororobasApiClient } from "../../api-client"
import { Message } from "./message"

/** Places inside a place load this many at a time: a state can hold hundreds of municipalities. */
export const CHILD_PLACES_PAGE_SIZE = 24

/** The article page shows this many posts about it. */
const PUBLICATIONS_IN_ARTICLE_PAGE_SIZE = 30

export class LoadPage extends Command.Service<LoadPage>()("wiki-article/LoadPage", {
  args: { lookup: WikiArticleLookup, language: SupportedLanguage },
  success: Schema.Union([Message.cases.SucceededLoadPage, Message.cases.FailedLoadPage]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ lookup, language }) =>
        api.wiki.getWikiArticleByHandleAndKind({ params: lookup, query: { language } }).pipe(
          Effect.map((page) => Message.SucceededLoadPage({ page })),
          Effect.catchTag("WikiArticleNotFoundError", () =>
            Effect.succeed(Message.FailedLoadPage({ error: { cause: "NotFound" } })),
          ),
          Effect.match({
            onFailure: (error) => Message.FailedLoadPage({ error: { cause: error } }),
            onSuccess: Function.identity,
          }),
        )
    }),
  )
}

export class LoadRelated extends Command.Service<LoadRelated>()("wiki-article/LoadRelated", {
  args: { lookup: WikiArticleLookup, language: SupportedLanguage },
  success: Schema.Union([Message.cases.SucceededLoadRelated, Message.cases.FailedLoadRelated]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ lookup, language }) =>
        api.wiki.listRelatedWikiArticles({ params: lookup, query: { language } }).pipe(
          Effect.match({
            onFailure: (error) => Message.FailedLoadRelated({ error: { cause: error } }),
            onSuccess: (articles) => Message.SucceededLoadRelated({ articles }),
          }),
        )
    }),
  )
}

export class LoadBookmarkers extends Command.Service<LoadBookmarkers>()(
  "wiki-article/LoadBookmarkers",
  {
    args: { lookup: WikiArticleLookup },
    success: Schema.Union([
      Message.cases.SucceededLoadBookmarkers,
      Message.cases.FailedLoadBookmarkers,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ lookup }) =>
        api.wiki.listWikiArticleBookmarkers({ params: lookup }).pipe(
          Effect.match({
            onFailure: (error) => Message.FailedLoadBookmarkers({ error: { cause: error } }),
            onSuccess: (bookmarkers) => Message.SucceededLoadBookmarkers({ bookmarkers }),
          }),
        )
    }),
  )
}

export class LoadContributors extends Command.Service<LoadContributors>()(
  "wiki-article/LoadContributors",
  {
    args: { lookup: WikiArticleLookup },
    success: Schema.Union([
      Message.cases.SucceededLoadContributors,
      Message.cases.FailedLoadContributors,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ lookup }) =>
        api.wiki.listWikiArticleContributors({ params: lookup }).pipe(
          Effect.match({
            onFailure: (error) => Message.FailedLoadContributors({ error: { cause: error } }),
            onSuccess: (contributors) => Message.SucceededLoadContributors({ contributors }),
          }),
        )
    }),
  )
}

export class LoadCultivars extends Command.Service<LoadCultivars>()("wiki-article/LoadCultivars", {
  args: { lookup: WikiArticleLookup, language: SupportedLanguage },
  success: Schema.Union([Message.cases.SucceededLoadCultivars, Message.cases.FailedLoadCultivars]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ lookup, language }) =>
        api.wiki.listWikiArticleCultivars({ params: lookup, query: { language } }).pipe(
          Effect.match({
            onFailure: (error) => Message.FailedLoadCultivars({ error: { cause: error } }),
            onSuccess: (cultivars) => Message.SucceededLoadCultivars({ cultivars }),
          }),
        )
    }),
  )
}

export class LoadChildPlaces extends Command.Service<LoadChildPlaces>()(
  "wiki-article/LoadChildPlaces",
  {
    args: { lookup: WikiArticleLookup, language: SupportedLanguage, currentPage: Schema.Int },
    success: Schema.Union([
      Message.cases.SucceededLoadChildPlaces,
      Message.cases.FailedLoadChildPlaces,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ lookup, language, currentPage }) =>
        api.wiki
          .listWikiArticleChildPlaces({
            params: lookup,
            query: { language, pageSize: CHILD_PLACES_PAGE_SIZE, currentPage },
          })
          .pipe(
            Effect.match({
              onFailure: (error) => Message.FailedLoadChildPlaces({ error: { cause: error } }),
              onSuccess: (page) => Message.SucceededLoadChildPlaces({ page }),
            }),
          )
    }),
  )
}

export class LoadPublications extends Command.Service<LoadPublications>()(
  "wiki-article/LoadPublications",
  {
    args: { wikiArticleId: WikiArticleId, language: SupportedLanguage },
    success: Schema.Union([
      Message.cases.SucceededLoadPublications,
      Message.cases.FailedLoadPublications,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ wikiArticleId, language }) =>
        api.publications
          .searchPublications({
            query: {
              wikiArticleId,
              language,
              pageSize: PUBLICATIONS_IN_ARTICLE_PAGE_SIZE,
              currentPage: 0,
            },
          })
          .pipe(
            Effect.match({
              onFailure: (error) => Message.FailedLoadPublications({ error: { cause: error } }),
              onSuccess: (publications) => Message.SucceededLoadPublications({ publications }),
            }),
          )
    }),
  )
}

export class SaveBookmark extends Command.Service<SaveBookmark>()("wiki-article/SaveBookmark", {
  args: { lookup: WikiArticleLookup, maybeState: Schema.Option(BookmarkState) },
  success: Schema.Union([Message.cases.SucceededSaveBookmark, Message.cases.FailedSaveBookmark]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ lookup, maybeState }) =>
        Option.match(maybeState, {
          onNone: () => api.wiki.removeWikiArticleBookmark({ params: lookup }),
          onSome: (state) =>
            api.wiki.setWikiArticleBookmark({ params: lookup, payload: { state } }),
        }).pipe(
          Effect.match({
            onFailure: () => Message.FailedSaveBookmark({ error: "Saving the bookmark failed" }),
            onSuccess: () => Message.SucceededSaveBookmark({ maybeState }),
          }),
        )
    }),
  )
}

export const CommandsLayer = Layer.mergeAll(
  LoadPage.layer,
  LoadRelated.layer,
  LoadBookmarkers.layer,
  LoadContributors.layer,
  LoadCultivars.layer,
  LoadChildPlaces.layer,
  LoadPublications.layer,
  SaveBookmark.layer,
)
