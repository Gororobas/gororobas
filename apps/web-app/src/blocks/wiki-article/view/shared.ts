import type { SupportedLanguage } from "@gororobas/domain/common/enums"
import type { WikiArticleQueriedPageData } from "@gororobas/domain/wiki/domain"
import { msg } from "@lingui/core/macro"
import { Style } from "@pleat/core"
import { DateTime, Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { View } from "effect/ui"

import { type WikiArticleTab, wikiArticleUrl } from "../../../app/route"
import type { ClientFailure } from "../../../lib/client-failure"
import { matchLoaded } from "../../../lib/load-result"
import { type Translator, translatorFor } from "../../../lib/translations"
import { EmptyState } from "../../../ui/empty-state"
import * as Icons from "../../../ui/icons"
import type { IconConfig } from "../../../ui/icons"
import { LoadingState, type LoadingStateConfig } from "../../../ui/loading-state"
import { pageColumnBleedStyle } from "../../../ui/styles/page-column"
import { TabNavigation } from "../../../ui/tab-navigation"
import { breakpoint, space } from "../../../ui/theme"
import type { WikiArticleViewBuilder } from "../composition"
import { Message } from "../message"
import type { Model } from "../model"

export type Page = WikiArticleQueriedPageData

/** The inputs most article sections render from. */
export type ArticleState = Readonly<{
  model: Model
  language: SupportedLanguage
  page: Page
  /** Dates read relative to it; without it, cards show the full date. */
  maybeToday: Option.Option<DateTime.Utc>
}>

export const sectionsStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  rowGap: space[5],
  paddingBlock: space[5],
}).pipe(Style.when(breakpoint.md, { rowGap: space[6], paddingBlock: space[8] }))

export const listStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  rowGap: space[3],
})

const tabIcons: Readonly<
  Record<WikiArticleTab, (config?: IconConfig) => View.Content<typeof Message.Type>>
> = {
  About: Icons.encyclopedia,
  Publications: Icons.clipboard,
  Photos: Icons.gallery,
  Contributions: Icons.users,
}

export const tabs = (
  {
    language,
    page,
    currentTab,
    label,
    isCompact = false,
  }: Readonly<{
    language: SupportedLanguage
    page: Page
    currentTab: WikiArticleTab
    label: string
    /** The compact header's tabs, smaller and without icons. */
    isCompact?: boolean
  }>,
  h: WikiArticleViewBuilder,
): View.Content<typeof Message.Type> => {
  const i18n = translatorFor(language)

  const entries: ReadonlyArray<readonly [WikiArticleTab, string]> = [
    ["About", i18n._(msg({ message: "About", context: "wiki article tab" }))],
    ["Publications", i18n._(msg`Publications`)],
    ["Photos", i18n._(msg`Photos`)],
    ["Contributions", i18n._(msg`Contributions`)],
  ]

  return TabNavigation.view(
    {
      ariaLabel: label,
      size: isCompact ? "compact" : "regular",
      // The compact header's tabs share a row with the name, away from the screen's edges.
      styles: isCompact ? [] : [pageColumnBleedStyle],
      items: entries.map(([tab, tabLabel]) => ({
        key: tab,
        label: tabLabel,
        href: wikiArticleUrl(language, { kind: page.kind, handle: page.handle, tab }),
        isCurrent: tab === currentTab,
        maybeIcon: tabIcons[tab],
      })),
    },
    h,
  )
}

export const asyncView = <A>(
  {
    asyncData,
    loading,
    onData,
    i18n,
  }: Readonly<{
    i18n: Translator
    asyncData: AsyncResult.AsyncResult<A, ClientFailure>
    loading: LoadingStateConfig<typeof Message.Type>
    onData: (data: A) => View.Content<typeof Message.Type>
  }>,
  h: WikiArticleViewBuilder,
): View.Content<typeof Message.Type> =>
  matchLoaded(asyncData, {
    onEmpty: () => LoadingState.view(loading, h),
    onFailure: () =>
      EmptyState.view(
        {
          icon: Icons.alertCircle,
          title: i18n._(msg`Couldn't load right now`),
          maybeDescription: Option.some(i18n._(msg`Try reloading the page in a moment.`)),
        },
        h,
      ),
    onData,
  })
