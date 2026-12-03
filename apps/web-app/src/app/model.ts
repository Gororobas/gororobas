import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"

import { SessionState } from "../session-access"
import { OpenSurface } from "../ui/popover-drawer"
import { ApplicationRoute } from "./route"

export const LanguageRequest = Schema.Struct({ language: SupportedLanguage, number: Schema.Int })

export const Model = Schema.Struct({
  route: ApplicationRoute,
  language: SupportedLanguage,
  maybeLanguageRequest: Schema.Option(LanguageRequest),
  maybeUnavailableLanguage: Schema.Option(SupportedLanguage),
  languageRequestCount: Schema.Int,
  session: SessionState,
  maybeToday: Schema.Option(Schema.DateTimeUtc),
  isSearchFieldFocusPending: Schema.Boolean,
  settingsMenu: OpenSurface,
})

export type Model = typeof Model.Type
