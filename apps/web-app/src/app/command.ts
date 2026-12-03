import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { DateTime, Effect, Layer, Schema } from "effect"
import { Command, Router } from "effect/ui"

import { SEARCH_FIELD_ID } from "../blocks/search"
import { LanguagePreferenceStore } from "../lib/language-preference"
import { RecentSearchesStore, RecentSearch, addRecentSearch } from "../lib/recent-searches"
import { Translations } from "../lib/translations"
import { SessionAccess } from "../session-access"
import { Message } from "./message"

export class NavigateInternal extends Command.Service<NavigateInternal>()("app/NavigateInternal", {
  args: { url: Schema.String },
  success: Message.cases.CompletedNavigateInternal,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const router = yield* Router.Router
      return ({ url }) => router.navigate(url).pipe(Effect.as(Message.CompletedNavigateInternal()))
    }),
  )
}

/** For paths without a language: the same page, at its URL in the app's language. */
export class ReplaceUrl extends Command.Service<ReplaceUrl>()("app/ReplaceUrl", {
  args: { url: Schema.String },
  success: Message.cases.CompletedReplaceUrl,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const router = yield* Router.Router
      return ({ url }) =>
        router.navigate(url, { replace: true }).pipe(Effect.as(Message.CompletedReplaceUrl()))
    }),
  )
}

export class LoadTranslations extends Command.Service<LoadTranslations>()("app/LoadTranslations", {
  args: { language: SupportedLanguage, requestNumber: Schema.Int },
  success: Schema.Union([
    Message.cases.CompletedLoadTranslations,
    Message.cases.FailedLoadTranslations,
  ]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const translations = yield* Translations

      return ({ language, requestNumber }) =>
        translations.load(language).pipe(
          Effect.as(Message.CompletedLoadTranslations({ language, requestNumber })),
          Effect.orElseSucceed(() => Message.FailedLoadTranslations({ language, requestNumber })),
        )
    }),
  )
}

export class SaveLanguagePreference extends Command.Service<SaveLanguagePreference>()(
  "app/SaveLanguagePreference",
  {
    args: { language: SupportedLanguage },
    success: Message.cases.CompletedSaveLanguagePreference,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* LanguagePreferenceStore
      return ({ language }) =>
        store.write(language).pipe(Effect.as(Message.CompletedSaveLanguagePreference()))
    }),
  )
}

export class LoadExternal extends Command.Service<LoadExternal>()("app/LoadExternal", {
  args: { href: Schema.String },
  success: Message.cases.CompletedLoadExternal,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const router = yield* Router.Router
      return ({ href }) => router.load(href).pipe(Effect.as(Message.CompletedLoadExternal()))
    }),
  )
}

export class FocusSearchField extends Command.Service<FocusSearchField>()("app/FocusSearchField", {
  success: Message.cases.CompletedFocusSearchField,
}) {
  static readonly layer = this.toLayer(() =>
    // The search page may have been left before it rendered.
    Effect.sync(() => document.getElementById(SEARCH_FIELD_ID)?.focus()).pipe(
      Effect.as(Message.CompletedFocusSearchField()),
    ),
  )
}

export class ReadToday extends Command.Service<ReadToday>()("app/ReadToday", {
  success: Message.cases.CompletedReadToday,
}) {
  static readonly layer = this.toLayer(() =>
    DateTime.now.pipe(Effect.map((today) => Message.CompletedReadToday({ today }))),
  )
}

export const EffectsLayer = Layer.mergeAll(
  NavigateInternal.layer,
  LoadExternal.layer,
  ReplaceUrl.layer,
  LoadTranslations.layer,
  SaveLanguagePreference.layer,
  ReadToday.layer,
  FocusSearchField.layer,
)

export class SignOutAccount extends Command.Service<SignOutAccount>()(
  "app/Gororobas/SignOutAccount",
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const session = yield* SessionAccess
      return () => session.signOut
    }),
  )
}

export class RememberOpenedResult extends Command.Service<RememberOpenedResult>()(
  "app/RememberOpenedResult",
  { args: RecentSearch },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* RecentSearchesStore
      return (search) =>
        store.read.pipe(Effect.flatMap((recent) => store.write(addRecentSearch(recent, search))))
    }),
  )
}
