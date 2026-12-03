import { Option } from "effect"

import { RememberOpenedResult } from "./command"
import {
  FocusSearchField,
  LoadExternal,
  LoadTranslations,
  NavigateInternal,
  ReplaceUrl,
  SaveLanguagePreference,
  SignOutAccount,
} from "./command"
import { Application } from "./definition"
import {
  ApplicationRoute,
  applicationRouteUrl,
  languageRedirectUrl,
  profileEditorUrl,
  searchUrl,
  urlToLocatedRoute,
} from "./route"
import { scopeType } from "./search-query"

export const update = Application.update({
  ClickedSearchLink: ($) => $.evolve({ isSearchFieldFocusPending: true }),
  PressedSearchShortcut: ($) =>
    ApplicationRoute.guards.Search($.model.route)
      ? $.run(FocusSearchField.make())
      : $.evolve({ isSearchFieldFocusPending: true }).run(
          NavigateInternal.make({ url: searchUrl($.model.language) }),
        ),
  ChangedUrl: ($, { url, followedLink }) => {
    const { maybeLanguage, route } = urlToLocatedRoute(url)
    const { language, maybeLanguageRequest, languageRequestCount, isSearchFieldFocusPending } =
      $.model
    const next = $.evolve({ settingsMenu: null })

    if (Option.isNone(maybeLanguage)) {
      return next.run(ReplaceUrl.make({ url: languageRedirectUrl(language, url) }))
    }

    const search = $.model.route

    const remembered =
      followedLink &&
      ApplicationRoute.guards.Search(search) &&
      !ApplicationRoute.guards.Search(route)
        ? next.run(
            ...Option.toArray(
              Option.map(search.query.text, (text) =>
                RememberOpenedResult.make({ text, type: scopeType(search.query.scope) }),
              ),
            ),
          )
        : next

    const navigation = remembered.evolve({ route, isSearchFieldFocusPending: false })
    const focus =
      isSearchFieldFocusPending && ApplicationRoute.guards.Search(route)
        ? navigation.run(FocusSearchField.make())
        : navigation

    if (maybeLanguage.value === language) {
      return focus.evolve({ maybeLanguageRequest: Option.none() })
    }

    if (
      Option.exists(maybeLanguageRequest, (request) => request.language === maybeLanguage.value)
    ) {
      return focus
    }

    const requestNumber = languageRequestCount + 1

    return focus
      .evolve({
        languageRequestCount: requestNumber,
        maybeLanguageRequest: Option.some({ language: maybeLanguage.value, number: requestNumber }),
      })
      .run(LoadTranslations.make({ language: maybeLanguage.value, requestNumber }))
  },
  ChangedSession: ($, { state }) => $.evolve({ session: state }),
  ChangedSettingsMenu: ($, { open }) => $.evolve({ settingsMenu: open }),
  CompletedOnboarding: ($) =>
    $.run(LoadExternal.make({ href: profileEditorUrl($.model.language) })),
  RequestedSignOut: ($) => $.run(SignOutAccount.make()),
  ChoseAccountLanguage: ($, { language }) =>
    $.run(NavigateInternal.make({ url: applicationRouteUrl(language, $.model.route) })),
  DeletedAccount: ($) => $.run(LoadExternal.make({ href: searchUrl($.model.language) })),
  CompletedReadToday: ($, { today }) => $.evolve({ maybeToday: Option.some(today) }),
  CompletedLoadTranslations: ($, { language, requestNumber }) =>
    Option.exists($.model.maybeLanguageRequest, (request) => request.number === requestNumber)
      ? $.evolve({
          language,
          maybeLanguageRequest: Option.none(),
          maybeUnavailableLanguage: Option.none(),
        }).run(SaveLanguagePreference.make({ language }))
      : $.model,
  FailedLoadTranslations: ($, { requestNumber }) =>
    Option.exists($.model.maybeLanguageRequest, (request) => request.number === requestNumber)
      ? $.evolve({
          maybeLanguageRequest: Option.none(),
          maybeUnavailableLanguage: Option.map(
            $.model.maybeLanguageRequest,
            (request) => request.language,
          ),
        })
      : $.model,
  CompletedFocusSearchField: ($) => $.model,
  CompletedNavigateInternal: ($) => $.model,
  CompletedLoadExternal: ($) => $.model,
  CompletedReplaceUrl: ($) => $.model,
  CompletedSaveLanguagePreference: ($) => $.model,
})
