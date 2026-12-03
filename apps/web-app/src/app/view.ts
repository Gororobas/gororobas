import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { msg } from "@lingui/core/macro"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { cssClass } from "@pleat/ui"
import { Array as EffectArray, Option } from "effect"
import { View } from "effect/ui"
import type { Component } from "effect/ui"

import { Authentication } from "../blocks/authentication/block"
import { ExternalDataAdminDashboard } from "../blocks/external-data-admin-dashboard"
import { ProfileEditor } from "../blocks/profile-editor/block"
import { Profile } from "../blocks/profile/block"
import { Search } from "../blocks/search/block"
import { WikiArticleDebug } from "../blocks/wiki-article-debug"
import { WikiArticle } from "../blocks/wiki-article/block"
import { intlTags, languageNames } from "../lib/language"
import { type Translator, translatorFor } from "../lib/translations"
import * as AppShell from "../ui/app-shell"
import { AppText } from "../ui/app-text"
import * as Icons from "../ui/icons"
import { popoverDrawer } from "../ui/popover-drawer"
import { profileAvatar } from "../ui/profile-avatar/view"
import { measure, space, toneColors, toneStyle } from "../ui/theme"
import { Application } from "./definition"
type ApplicationViewBuilder = Component.Helper<typeof Application>

import { Message } from "./message"
import type { Model } from "./model"
import {
  ApplicationRoute,
  applicationRouteUrl,
  loginUrl,
  profileEditorUrl,
  searchUrl,
  observationLogQueryOf,
  observationLogQueryKey,
} from "./route"
import {
  type SearchType,
  peopleScope,
  publicationsScope,
  scopeType,
  wikiScope,
} from "./search-query"

// SHARED STYLES

// The document scrolls, so the app bar leaves with the content and pages can pin their own headers.
// `clip` keeps a stray wide element from scrolling the whole page sideways on phones, and,
// unlike `hidden`, doesn't create a scroll container, so sticky headers keep working.
const shellStyle = Style.make({
  display: "flex",
  minBlockSize: "100dvh",
  flexDirection: "column",
  overflowX: "clip",
})

const mainStyle = Style.make({ display: "flex", flex: 1, flexDirection: "column" })

/** Search and articles lay out their own wide columns; other pages read as one column. */
const proseStyle = Style.make({
  inlineSize: "100%",
  maxInlineSize: measure.prose,
  marginInline: "auto",
})

const notFoundStyle = Style.make({ display: "grid", rowGap: space[3], padding: space[6] })

// NAVIGATION

const isSearchType = (route: ApplicationRoute, type: SearchType) =>
  ApplicationRoute.guards.Search(route) && Option.contains(scopeType(route.query.scope), type)

const navigationItems = (
  model: Model,
  i18n: Translator,
): ReadonlyArray<AppShell.NavigationItem> => [
  {
    label: i18n._(msg`Encyclopedia`),
    href: searchUrl(model.language, { scope: wikiScope() }),
    icon: Icons.encyclopedia,
    isCurrent:
      isSearchType(model.route, "wiki") || ApplicationRoute.guards.WikiArticle(model.route),
  },
  {
    label: i18n._(msg`Publications`),
    href: searchUrl(model.language, { scope: publicationsScope() }),
    icon: Icons.clipboard,
    isCurrent: isSearchType(model.route, "publications"),
  },
  {
    label: i18n._(msg`People`),
    href: searchUrl(model.language, { scope: peopleScope() }),
    icon: Icons.users,
    isCurrent: isSearchType(model.route, "people") || ApplicationRoute.guards.Profile(model.route),
  },
]

/** The current page in every language, so switching keeps people where they are. */
const languageLinks = (model: Model): ReadonlyArray<AppShell.LanguageLink> =>
  SupportedLanguage.literals.map((language) => ({
    name: languageNames[language],
    href: applicationRouteUrl(language, model.route),
    hreflang: intlTags[language],
    isCurrent: language === model.language,
  }))

/**
 * One menu for settings: visitors open it from a globe, beside signing in; people signed in from
 * their avatar, with their account first.
 */
const settingsMenu = (
  { model, i18n }: Readonly<{ model: Model; i18n: Translator }>,
  h: ApplicationViewBuilder,
): View.Children<typeof Message.Type, never> => {
  const maybeName = Option.fromNullishOr(model.session.identity?.name)
  const languagesLabel = i18n._(msg`Language`)
  const currentLanguage = languageNames[model.language]

  return [
    popoverDrawer(h, {
      id: "app-settings-menu",
      open: model.settingsMenu,
      onOpenChange: (open) => Message.ChangedSettingsMenu({ open }),
      title: Option.getOrElse(maybeName, () => languagesLabel),
      trigger: Option.match(maybeName, {
        onNone: () => ({
          children: [Icons.globe({ size: "md" })],
          className: cssClass(AppShell.globeTriggerStyle),
          ariaLabel: i18n._(msg`Language: ${currentLanguage}`),
        }),
        onSome: (name) => ({
          children: [profileAvatar({ name, maybePhotoUrl: Option.none(), size: "compact" }, h)],
          className: cssClass(AppShell.avatarTriggerStyle),
          ariaLabel: i18n._(msg`${name}'s menu`),
        }),
      }),
      toContent: () =>
        AppShell.menuContent(
          {
            maybeAccount: Option.map(maybeName, () => ({
              label: i18n._(msg`Your account`),
              href: profileEditorUrl(model.language),
            })),
            languagesLabel,
            languages: languageLinks(model),
          },
          h,
        ),
      anchor: { placement: "bottom-end", gap: 6, padding: 8 },
      panelClassName: cssClass(AppShell.menuPanelStyle),
    }),
    ...(Option.isNone(maybeName)
      ? [AppShell.signInButton({ label: i18n._(msg`Sign in`), href: loginUrl(model.language) }, h)]
      : []),
  ]
}

/** Search takes over the app bar: no navigation, settings or account compete with the field. */
const header = (
  {
    model,
    i18n,
    search,
  }: Readonly<{
    model: Model
    i18n: Translator
    search: View.Content<typeof Message.Type>
  }>,
  h: ApplicationViewBuilder,
): View.Content<typeof Message.Type> => {
  const isSearching = ApplicationRoute.guards.Search(model.route)

  return AppShell.header(
    {
      homeHref: searchUrl(model.language),
      homeLabel: i18n._(msg`Gororobas: home`),
      navigationLabel: i18n._(msg`Main navigation`),
      search,
      navigation: isSearching ? [] : navigationItems(model, i18n),
      trailing: isSearching ? [] : settingsMenu({ model, i18n }, h),
    },
    h,
  )
}

const noticeStyle = Style.make({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "baseline",
  columnGap: space[3],
  rowGap: space[1],
  paddingBlock: space[2],
  paddingInline: space[4],
  backgroundColor: toneColors.backgroundMuted,
})

/** Says which language failed to load, and retries it through its link. */
const languageNotice = (
  { model, i18n }: Readonly<{ model: Model; i18n: Translator }>,
  h: ApplicationViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> =>
  EffectArray.fromOption(
    Option.map(model.maybeUnavailableLanguage, (unavailable) => {
      const unavailableName = languageNames[unavailable]
      const currentName = languageNames[model.language]

      return h.div
        .attr("role", "alert")
        .pipe(css(toneStyle("secondary"), noticeStyle))
        .children([
          AppText.view(
            {
              element: "p",
              appearance: "footnote",
              children: [
                i18n._(
                  msg`${unavailableName} couldn't load, so Gororobas is in ${currentName} for now.`,
                ),
              ],
            },
            h,
          ),
          h.a
            .attr("href", String(applicationRouteUrl(unavailable, model.route)))
            .children([i18n._(msg`Try again`)]),
        ])
    }),
  )

const notFound = (
  { path, i18n }: Readonly<{ path: string; i18n: Translator }>,
  h: ApplicationViewBuilder,
): View.Content<typeof Message.Type> =>
  h.section.pipe(css(notFoundStyle)).children([
    AppText.view(
      {
        element: "h1",
        appearance: "xl",
        weight: "semibold",
        children: [i18n._(msg`Page not found`)],
      },
      h,
    ),
    AppText.view(
      { element: "p", isMuted: true, children: [i18n._(msg`There is nothing at ${path}.`)] },
      h,
    ),
  ])

const prose = (
  content: View.Content<typeof Message.Type>,
  h: ApplicationViewBuilder,
): View.Content<typeof Message.Type> => h.div.pipe(css(proseStyle)).children([content])

const page = (
  { model, i18n }: Readonly<{ model: Model; i18n: Translator }>,
  h: ApplicationViewBuilder,
) => {
  const { language, maybeToday } = model
  const isSignedIn = model.session.identity !== null

  return ApplicationRoute.match(model.route, {
    Search: ({ query }) => Search(h, { key: "search", props: { language, query, maybeToday } }),
    WikiArticle: ({ kind, handle, tab }) =>
      WikiArticle(h, {
        key: `${language}/${kind}/${handle}`,
        props: { lookup: { kind, handle }, language, tab, isSignedIn, maybeToday },
      }),
    Profile: ({ handle, tab }) =>
      Profile(h, { key: `${language}/${handle}`, props: { handle, tab, language, maybeToday } }),
    WikiArticleDebug: ({ wikiArticleId }) =>
      WikiArticleDebug(h, { key: wikiArticleId, props: { wikiArticleId, language } }),
    Login: () => View.text(""),
    ProfileEditor: ({ section }) =>
      ProfileEditor(h, {
        key: "profile-editor",
        props: {
          language,
          section,
          sessionPhase: isSignedIn
            ? "SignedIn"
            : model.session.status === "Checking"
              ? "Restoring"
              : "SignedOut",
        },
        onEmit: {
          RequestedSignOut: () => Message.RequestedSignOut(),
          ChoseLanguage: ({ language }) => Message.ChoseAccountLanguage({ language }),
          DeletedAccount: () => Message.DeletedAccount(),
        },
      }),
    ExternalDataAdminDashboard: (route) => {
      const query = observationLogQueryOf(route)
      return ExternalDataAdminDashboard(h, {
        key: observationLogQueryKey(query),
        props: { query, language },
      })
    },
    NotFound: ({ path }) => prose(notFound({ path, i18n }, h), h),
  })
}

export const title = (route: ApplicationRoute, i18n: Translator): string =>
  ApplicationRoute.match(route, {
    Search: () => i18n._(msg`Search | Gororobas`),
    WikiArticle: () => i18n._(msg`Encyclopedia | Gororobas`),
    WikiArticleDebug: () => i18n._(msg`Debugging | Gororobas`),
    Profile: () => i18n._(msg`People | Gororobas`),
    Login: () => i18n._(msg`Sign in | Gororobas`),
    ProfileEditor: () => i18n._(msg`Your account | Gororobas`),
    ExternalDataAdminDashboard: () => i18n._(msg`External data | Gororobas`),
    NotFound: () => i18n._(msg`Page not found | Gororobas`),
  })

export const view = Application.view((h, model) => {
  const i18n = translatorFor(model.language)
  const isSearching = ApplicationRoute.guards.Search(model.route)
  const isLogin = ApplicationRoute.guards.Login(model.route)

  return h.div.pipe(css(shellStyle)).children(
    isSearching
      ? undefined
      : header(
          {
            model,
            i18n,
            search: AppShell.searchLink(
              {
                href: searchUrl(model.language),
                onClick: Message.ClickedSearchLink(),
                label: i18n._(msg`Search`),
                ariaLabel: i18n._(msg`Open search`),
              },
              h,
            ),
          },
          h,
        ),
    ...languageNotice({ model, i18n }, h),
    h.main.pipe(css(mainStyle)).children(
      h.div.attr("hidden", isLogin ? undefined : "").children(
        Authentication(h, {
          key: "authentication",
          props: { language: model.language },
          onEmit: { CompletedOnboarding: () => Message.CompletedOnboarding() },
        }),
      ),
      Option.isNone(model.maybeLanguageRequest) ? page({ model, i18n }, h) : undefined,
    ),
    isSearching
      ? undefined
      : AppShell.bottomNavigation(
          {
            label: i18n._(msg`Main navigation`),
            items: navigationItems(model, i18n),
          },
          h,
        ),
  )
})
