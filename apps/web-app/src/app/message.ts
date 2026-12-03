import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"

import { SessionState } from "../session-access"
import { OpenSurface } from "../ui/popover-drawer"

export const Message = UiSchema.TaggedEnum({
  ClickedSearchLink: {},
  PressedSearchShortcut: {},
  CompletedFocusSearchField: {},
  ChangedUrl: { url: Schema.String, followedLink: Schema.Boolean },
  ChangedSession: { state: SessionState },
  ChangedSettingsMenu: { open: OpenSurface },
  CompletedOnboarding: {},
  RequestedSignOut: {},
  ChoseAccountLanguage: { language: SupportedLanguage },
  DeletedAccount: {},
  CompletedNavigateInternal: {},
  CompletedLoadExternal: {},
  CompletedReadToday: { today: Schema.DateTimeUtc },
  CompletedReplaceUrl: {},
  CompletedLoadTranslations: { language: SupportedLanguage, requestNumber: Schema.Int },
  FailedLoadTranslations: { language: SupportedLanguage, requestNumber: Schema.Int },
  CompletedSaveLanguagePreference: {},
})
