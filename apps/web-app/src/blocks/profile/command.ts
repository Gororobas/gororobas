import { BookmarkState, PublicationKind, SupportedLanguage } from "@gororobas/domain/common/enums"
import { ProfileId } from "@gororobas/domain/common/ids"
import { Handle } from "@gororobas/domain/common/primitives"
import { WikiArticleKind } from "@gororobas/domain/wiki/domain"
import { Effect, Function, Layer, Option, Schema } from "effect"
import { Command } from "effect/ui"

import { GororobasApiClient } from "../../api-client"
import { Message } from "./message"

/** Publications load this many at a time, as the reader scrolls. */
export const PUBLICATIONS_PAGE_SIZE = 12

const currentPage = Schema.Int

export class LoadPage extends Command.Service<LoadPage>()("profile/LoadPage", {
  args: { handle: Handle },
  success: Schema.Union([Message.cases.SucceededLoadPage, Message.cases.FailedLoadPage]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ handle }) =>
        api.profiles.getProfileByHandle({ params: { handle } }).pipe(
          Effect.map((page) => Message.SucceededLoadPage({ page })),
          Effect.catchTag("ProfileNotFoundError", () =>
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

export class LoadPublications extends Command.Service<LoadPublications>()(
  "profile/LoadPublications",
  {
    args: {
      ownerProfileId: ProfileId,
      language: SupportedLanguage,
      maybeKind: Schema.Option(PublicationKind),
      currentPage,
    },
    success: Schema.Union([
      Message.cases.SucceededLoadPublications,
      Message.cases.FailedLoadPublications,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ ownerProfileId, language, maybeKind, currentPage }) =>
        api.publications
          .searchPublications({
            query: {
              ownerProfileId,
              language,
              ...Option.match(maybeKind, { onNone: () => ({}), onSome: (kind) => ({ kind }) }),
              pageSize: PUBLICATIONS_PAGE_SIZE,
              currentPage,
            },
          })
          .pipe(
            Effect.match({
              onFailure: (error) => Message.FailedLoadPublications({ error: { cause: error } }),
              onSuccess: (publications) =>
                Message.SucceededLoadPublications({ publications, currentPage }),
            }),
          )
    }),
  )
}

export class LoadPhotos extends Command.Service<LoadPhotos>()("profile/LoadPhotos", {
  args: { handle: Handle, currentPage },
  success: Schema.Union([Message.cases.SucceededLoadPhotos, Message.cases.FailedLoadPhotos]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ handle, currentPage }) =>
        api.profiles.listProfilePhotos({ params: { handle }, query: { currentPage } }).pipe(
          Effect.match({
            onFailure: (error) => Message.FailedLoadPhotos({ error: { cause: error } }),
            onSuccess: (photos) => Message.SucceededLoadPhotos({ photos, currentPage }),
          }),
        )
    }),
  )
}

export class LoadContributions extends Command.Service<LoadContributions>()(
  "profile/LoadContributions",
  {
    args: { handle: Handle, language: SupportedLanguage, currentPage },
    success: Schema.Union([
      Message.cases.SucceededLoadContributions,
      Message.cases.FailedLoadContributions,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ handle, language, currentPage }) =>
        api.profiles
          .listProfileWikiContributions({ params: { handle }, query: { language, currentPage } })
          .pipe(
            Effect.match({
              onFailure: (error) => Message.FailedLoadContributions({ error: { cause: error } }),
              onSuccess: (contributions) =>
                Message.SucceededLoadContributions({ contributions, currentPage }),
            }),
          )
    }),
  )
}

export class LoadBookmarks extends Command.Service<LoadBookmarks>()("profile/LoadBookmarks", {
  args: {
    handle: Handle,
    language: SupportedLanguage,
    maybeKind: Schema.Option(WikiArticleKind),
    maybeState: Schema.Option(BookmarkState),
    currentPage,
  },
  success: Schema.Union([Message.cases.SucceededLoadBookmarks, Message.cases.FailedLoadBookmarks]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ handle, language, maybeKind, maybeState, currentPage }) =>
        api.profiles
          .listProfileBookmarks({
            params: { handle },
            query: {
              language,
              currentPage,
              ...Option.match(maybeKind, { onNone: () => ({}), onSome: (kind) => ({ kind }) }),
              ...Option.match(maybeState, { onNone: () => ({}), onSome: (state) => ({ state }) }),
            },
          })
          .pipe(
            Effect.match({
              onFailure: (error) => Message.FailedLoadBookmarks({ error: { cause: error } }),
              onSuccess: (bookmarks) => Message.SucceededLoadBookmarks({ bookmarks, currentPage }),
            }),
          )
    }),
  )
}

export const CommandsLayer = Layer.mergeAll(
  LoadPage.layer,
  LoadPublications.layer,
  LoadPhotos.layer,
  LoadContributions.layer,
  LoadBookmarks.layer,
)
