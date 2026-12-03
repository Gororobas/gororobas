import { Option } from "effect"

import { ReadToday, ReplaceUrl, SaveLanguagePreference } from "./command"
import { Application } from "./definition"
import { languageRedirectUrl, urlToLocatedRoute } from "./route"

export const init = Application.init(($) => {
  const { flags, initialUrl } = $.props
  const { maybeLanguage, route } = urlToLocatedRoute(initialUrl)

  return $.set({
    route,
    language: flags.language,
    maybeLanguageRequest: Option.none(),
    maybeUnavailableLanguage: flags.maybeUnavailableLanguage,
    languageRequestCount: 0,
    session: { status: "Checking", identity: null },
    maybeToday: Option.none(),
    isSearchFieldFocusPending: false,
    settingsMenu: null,
  }).run(
    ReadToday.make(),
    SaveLanguagePreference.make({ language: flags.language }),
    ...(Option.isNone(maybeLanguage)
      ? [ReplaceUrl.make({ url: languageRedirectUrl(flags.language, initialUrl) })]
      : []),
  )
})
