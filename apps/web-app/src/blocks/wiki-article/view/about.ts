import type { SupportedLanguage } from "@gororobas/domain/common/enums"
import type { WikiArticleContributor } from "@gororobas/domain/wiki/domain"
import { msg, plural, select } from "@lingui/core/macro"
import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, DateTime, HashMap, Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { View } from "effect/ui"

import { wikiArticleUrl } from "../../../app/route"
import { intlTags } from "../../../lib/language"
import { translateLabels, translatorFor } from "../../../lib/translations"
import { bookmarkVocabularies, wikiKindLabels } from "../../../lib/vocabulary"
import { nameParts } from "../../../lib/wiki-article-names"
import { AppText } from "../../../ui/app-text"
import { EmptyState } from "../../../ui/empty-state"
import { FilterChips } from "../../../ui/filter-chips"
import * as Icons from "../../../ui/icons"
import * as PlaceOutline from "../../../ui/place-outline/view"
import { ProfileRow } from "../../../ui/profile-row"
import { PublicationCard } from "../../../ui/publication-card"
import { RichText } from "../../../ui/rich-text"
import { SectionCard, cardBleedStyle } from "../../../ui/section-card"
import { focusRingDeclarations } from "../../../ui/styles/focus-ring"
import { twoLineClampStyle } from "../../../ui/styles/line-clamp"
import { overflowFadeStyle } from "../../../ui/styles/overflow-fade"
import { pageColumnBleedStyle } from "../../../ui/styles/page-column"
import { resultGridContainerStyle, resultGridStyle } from "../../../ui/styles/result-grid"
import { breakpoint, fontWeight, radius, space, toneColors, tones } from "../../../ui/theme"
import { UntranslatedNotice } from "../../../ui/untranslated-notice"
import { WikiArticleCard } from "../../../ui/wiki-article-card"
import type { WikiArticleViewBuilder } from "../composition"
import { Message } from "../message"
import { type Model } from "../model"
import { photoCredit } from "./attribution"
import * as BookmarkPicker from "./bookmark-picker"
import * as ChildPlaces from "./child-places"
import * as ExternalData from "./external-data"
import * as Overview from "./overview"
import { type ArticlePhoto, articlePhotos } from "./photos"
import { type ArticleState, type Page, asyncView, listStyle, sectionsStyle } from "./shared"

const HERO_PHOTO_COUNT = 5
const PREVIEW_PUBLICATION_COUNT = 4
const PREVIEW_PHOTO_COUNT = 5
const PREVIEW_RELATED_COUNT = 8
const PREVIEW_CONTRIBUTOR_COUNT = 3

// SHARED STYLES

/**
 * In one column the strip runs to the screen's edges, so the next photo slides in from beyond
 * them instead of being cut at the column's padding. Beside the sidebar it stays in its column,
 * and the fade marks the edge where photos continue.
 */
const heroStyle = Style.make({
  display: "flex",
  gap: space[3],
  overflowX: "auto",
  scrollSnapType: "x mandatory",
  scrollbarWidth: "none",
}).pipe(
  Style.merge(pageColumnBleedStyle),
  Style.merge(overflowFadeStyle),
  Style.when(breakpoint.lg, { marginInline: 0, paddingInline: 0, scrollPaddingInline: 0 }),
)

/** A card the photo sits in whole, uncropped, with its caption below. */
const heroSlideStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  rowGap: space[2],
  flex: "0 0 100%",
  scrollSnapAlign: "center",
  aspectRatio: "4 / 3",
  maxBlockSize: "30rem",
  margin: 0,
  padding: space[4],
  borderRadius: radius.lg,
  backgroundColor: toneColors.backgroundCard,
})

/** Whatever room the caption leaves: the photo grows to fit it in either direction. */
const heroStageStyle = Style.make({
  flex: 1,
  minBlockSize: 0,
  display: "grid",
  placeItems: "center",
  containerType: "size",
})

/** Sized to the photo's own shape, so the credit badge sits on the photo's corner. */
const heroFrameStyle = Style.make({ position: "relative", maxInlineSize: "100%" })

const heroLinkStyle = Style.make({
  display: "block",
  blockSize: "100%",
  overflow: "hidden",
  borderRadius: radius.md,
  backgroundColor: tones.primary.ramp[300],
  outline: "none",
}).pipe(Style.when(When.focusVisible, focusRingDeclarations))

/** With more photos, the next one peeks in so the strip reads as scrollable. */
const heroSlidePeekStyle = Style.make({ flexBasis: "88%" })

const heroImageStyle = Style.make({
  display: "block",
  inlineSize: "100%",
  blockSize: "100%",
  objectFit: "cover",
})

const heroCaptionStyle = Style.make({
  textAlign: "center",
  color: tones.neutral.shade[800],
})

/** Providers don't always tell a photo's size; a landscape frame then stands in for it. */
const UNKNOWN_HERO_DIMENSIONS = { width: 4, height: 3 }

/** As large as the stage allows, keeping the photo's shape: the stage's width or height bounds it. */
const heroFrameSize = (photo: ArticlePhoto) => {
  const { width, height } = Option.getOrElse(photo.maybeDimensions, () => UNKNOWN_HERO_DIMENSIONS)

  return {
    "aspect-ratio": `${width} / ${height}`,
    "inline-size": `min(100cqi, ${(width / height) * 100}cqb)`,
  }
}

const carouselStyle = Style.make({
  display: "flex",
  gap: space[3],
  overflowX: "auto",
  scrollSnapType: "x mandatory",
  paddingBlockEnd: space[1],
})

const carouselItemStyle = Style.make({
  flex: "0 0 min(22rem, 88%)",
  scrollSnapAlign: "start",
})
const photoStripStyle = Style.make({ display: "flex", gap: space[3], overflowX: "auto" })

const photoThumbnailStyle = Style.make({
  flex: "0 0 auto",
  blockSize: "6.5rem",
  aspectRatio: "4 / 3",
  objectFit: "cover",
  borderRadius: radius.md,
})

const morePhotosStyle = Style.make({
  display: "grid",
  placeItems: "center",
  flex: "0 0 auto",
  blockSize: "6.5rem",
  aspectRatio: "4 / 3",
  borderRadius: radius.md,
  backgroundColor: tones.primary.ramp[400],
  color: tones.neutral.ramp[700],
  fontWeight: fontWeight.semibold,
  outline: "none",
}).pipe(Style.when(When.focusVisible, focusRingDeclarations))

const contributorCountStyle = Style.make({
  display: "grid",
  justifyItems: "end",
  textAlign: "end",
})

const contentStyle = Style.make({ color: toneColors.foreground })

// SECTIONS

/** A photo's description, below it, cut to two lines: the full text is on hover and in the photo's alt. */
const heroCaption = (
  photo: ArticlePhoto,
  h: WikiArticleViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> =>
  EffectArray.fromOption(
    Option.map(photo.maybeCaption, (text) =>
      h.figcaption
        .attr("title", String(text))
        .pipe(css(heroCaptionStyle, twoLineClampStyle))
        .children([AppText.view({ element: "span", appearance: "footnote", children: [text] }, h)]),
    ),
  )

/** Featured photos; each opens the article's photos. */
const hero = (
  { model, language, page }: Readonly<{ model: Model; language: SupportedLanguage; page: Page }>,
  h: WikiArticleViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const i18n = translatorFor(language)
  const { name, gender } = nameParts(page)
  const seePhotosLabel = i18n._(msg`${select(gender, { other: `See photos of ${name}` })}`)

  return EffectArray.match(articlePhotos(page).slice(0, HERO_PHOTO_COUNT), {
    onEmpty: () => [],
    onNonEmpty: (slides) => [
      h.div
        .attr("role", "group")
        .attr("aria-label", String(i18n._(msg`Featured photos`)))
        .pipe(css(heroStyle))
        .children(
          slides.map((photo) =>
            h.figure
              .key(photo.key)
              .pipe(css(heroSlideStyle, ...(slides.length > 1 ? [heroSlidePeekStyle] : [])))
              .children([
                h.div.pipe(css(heroStageStyle)).children([
                  h.div
                    .style(heroFrameSize(photo))
                    .pipe(css(heroFrameStyle))
                    .children([
                      h.a
                        .attr(
                          "href",
                          String(
                            wikiArticleUrl(language, {
                              kind: page.kind,
                              handle: page.handle,
                              tab: "Photos",
                            }),
                          ),
                        )
                        .attr("aria-label", String(seePhotosLabel))
                        .pipe(css(heroLinkStyle))
                        .children([
                          h.img
                            .attr("src", String(photo.src(1280)))
                            .attr("alt", String(Option.getOrElse(photo.maybeCaption, () => "")))
                            .pipe(css(heroImageStyle)),
                        ]),
                      ...photoCredit({ model, language, photo, corner: "topEnd" }, h),
                    ]),
                ]),
                ...heroCaption(photo, h),
              ]),
          ),
        ),
    ],
  })
}

const bookmarkers = (
  { model, language, page }: ArticleState,
  h: WikiArticleViewBuilder,
): View.Content<typeof Message.Type> => {
  const i18n = translatorFor(language)
  const groupLabels = translateLabels(i18n, bookmarkVocabularies[page.kind].groups)

  return SectionCard.view(
    {
      title: groupLabels.INTERESTED,
      icon: Icons.heart,
      children: [
        FilterChips.view(
          {
            label: i18n._(msg`Filter by status`),
            allLabel: i18n._(msg`All`),
            options: (["INTERESTED", "ACTIVE", "PREVIOUSLY_ACTIVE"] as const).map(
              (state) => [state, groupLabels[state]] as const,
            ),
            selected: model.maybeBookmarkerFilter,
            toMessage: (maybeState) => Message.ClickedBookmarkerFilter({ maybeState }),
          },
          h,
        ),
        asyncView(
          {
            i18n,
            asyncData: model.bookmarkersAsyncData,
            loading: { label: i18n._(msg`Loading who follows it`), shape: "rows", count: 2 },
            onData: (all) =>
              EffectArray.match(
                all.filter((bookmarker) =>
                  Option.match(model.maybeBookmarkerFilter, {
                    onNone: () => true,
                    onSome: (state) => bookmarker.state === state,
                  }),
                ),
                {
                  onEmpty: () =>
                    EmptyState.view(
                      {
                        icon: Icons.heart,
                        title: i18n._(msg`Nobody here yet`),
                        maybeDescription: Option.some(
                          i18n._(
                            msg`Save this article to show up here and find people interested in it too.`,
                          ),
                        ),
                      },
                      h,
                    ),
                  onNonEmpty: (shown) =>
                    h.div
                      .pipe(css(listStyle))
                      .children(
                        shown.map((bookmarker) =>
                          h.div
                            .key(bookmarker.profile.id)
                            .children([
                              ProfileRow.view({ profile: bookmarker.profile, language }, h),
                            ]),
                        ),
                      ),
                },
              ),
          },
          h,
        ),
      ],
    },
    h,
  )
}

const aboutContent = (
  { page, language }: Readonly<{ page: Page; language: SupportedLanguage }>,
  h: WikiArticleViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const { name, gender } = nameParts(page)
  const i18n = translatorFor(language)
  const title = i18n._(msg`${select(gender, { other: `About ${name}` })}`)
  const maybeFallback = UntranslatedNotice.maybeFallbackLanguage({
    contentLanguage: page.language,
    readerLanguage: language,
  })

  return EffectArray.fromOption(
    Option.map(page.content, (content) =>
      SectionCard.view(
        {
          title,
          icon: Icons.bulb,
          actions: EffectArray.fromOption(
            Option.map(maybeFallback, (contentLanguage) =>
              UntranslatedNotice.badge({ contentLanguage, readerLanguage: language, i18n }, h),
            ),
          ),
          children: [
            h.div
              .attr("lang", String(page.language))
              .pipe(css(contentStyle))
              .children([RichText.view({ document: content, i18n: translatorFor(language) }, h)]),
          ],
        },
        h,
      ),
    ),
  )
}

/** Only shown once it has posts: an empty preview would only repeat the Posts tab's empty state. */
const publicationsPreview = (
  { model, language, page, maybeToday }: ArticleState,
  h: WikiArticleViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const i18n = translatorFor(language)
  const { name, gender } = nameParts(page)

  return EffectArray.fromOption(
    Option.filter(
      AsyncResult.value(model.publicationsAsyncData),
      EffectArray.isReadonlyArrayNonEmpty,
    ),
  ).map((publications) =>
    SectionCard.view(
      {
        title: i18n._(msg`Publications`),
        icon: Icons.clipboard,
        footerLink: {
          label: i18n._(msg`${select(gender, { other: `All posts about ${name}` })}`),
          href: wikiArticleUrl(language, {
            kind: page.kind,
            handle: page.handle,
            tab: "Publications",
          }),
        },
        children: [
          h.div.pipe(css(carouselStyle, cardBleedStyle)).children(
            publications.slice(0, PREVIEW_PUBLICATION_COUNT).map((publication) =>
              h.div
                .key(publication.id)
                .pipe(css(carouselItemStyle))
                .children([PublicationCard.view({ language, publication, maybeToday }, h)]),
            ),
          ),
        ],
      },
      h,
    ),
  )
}

const cultivarItemStyle = Style.make({
  flex: "0 0 min(20rem, 85%)",
  scrollSnapAlign: "start",
})

/** A plant's varieties, each a card with its photo. Only shown when the plant has some. */
const cultivars = (
  { model, language, page }: Readonly<{ model: Model; language: SupportedLanguage; page: Page }>,
  h: WikiArticleViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const { name, gender } = nameParts(page)
  const title = translatorFor(language)._(msg`${select(gender, { other: `Varieties of ${name}` })}`)

  return EffectArray.fromOption(
    Option.filter(AsyncResult.value(model.cultivarsAsyncData), EffectArray.isReadonlyArrayNonEmpty),
  ).map((varieties) =>
    SectionCard.view(
      {
        title,
        icon: Icons.layers,
        children: [
          h.div.pipe(css(carouselStyle, cardBleedStyle)).children(
            varieties.map((cultivar) =>
              h.div
                .key(cultivar.id)
                .pipe(css(cultivarItemStyle))
                .children([
                  WikiArticleCard.view(
                    {
                      article: cultivar,
                      language,
                      maybeBookmarkState: HashMap.get(model.viewerBookmarks, cultivar.id),
                    },
                    h,
                  ),
                ]),
            ),
          ),
        ],
      },
      h,
    ),
  )
}

/** Only shown once it has articles: an empty "related" list says nothing useful. */
const related = (
  { model, language }: Readonly<{ model: Model; language: SupportedLanguage }>,
  h: WikiArticleViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const i18n = translatorFor(language)

  return EffectArray.fromOption(
    Option.map(
      Option.filter(AsyncResult.value(model.relatedAsyncData), EffectArray.isReadonlyArrayNonEmpty),
      (articles) => {
        const kinds = EffectArray.dedupe(articles.map((article) => article.kind))

        const shown = articles
          .filter((article) =>
            Option.match(model.maybeRelatedKindFilter, {
              onNone: () => true,
              onSome: (kind) => article.kind === kind,
            }),
          )
          .slice(0, PREVIEW_RELATED_COUNT)

        return h.div.pipe(css(listStyle, resultGridContainerStyle)).children([
          ...(kinds.length > 1
            ? [
                FilterChips.view(
                  {
                    label: i18n._(msg`Filter by kind`),
                    allLabel: i18n._(msg`All`),
                    options: kinds.map(
                      (kind) => [kind, i18n._(wikiKindLabels[kind].plural)] as const,
                    ),
                    selected: model.maybeRelatedKindFilter,
                    toMessage: (maybeKind) => Message.ClickedRelatedKindFilter({ maybeKind }),
                  },
                  h,
                ),
              ]
            : []),
          ...EffectArray.match(shown, {
            onEmpty: () => [
              EmptyState.view(
                { icon: Icons.encyclopedia, title: i18n._(msg`No articles of this kind`) },
                h,
              ),
            ],
            onNonEmpty: (nonEmpty) => [
              h.div.pipe(css(resultGridStyle)).children(
                nonEmpty.map((article) =>
                  h.div.key(article.id).children([
                    WikiArticleCard.view(
                      {
                        article,
                        language,
                        maybeBookmarkState: HashMap.get(model.viewerBookmarks, article.id),
                      },
                      h,
                    ),
                  ]),
                ),
              ),
            ],
          }),
        ])
      },
    ),
  ).map((content) =>
    SectionCard.view(
      { title: i18n._(msg`Related articles`), icon: Icons.encyclopedia, children: [content] },
      h,
    ),
  )
}

const photosPreview = (
  { page, language }: Readonly<{ page: Page; language: SupportedLanguage }>,
  h: WikiArticleViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const photos = articlePhotos(page)
  const remaining = photos.length - PREVIEW_PHOTO_COUNT
  const i18n = translatorFor(language)

  // A single photo is already the hero's; repeating it here adds nothing.
  return photos.length <= 1
    ? []
    : [
        SectionCard.view(
          {
            title: i18n._(msg`Photos`),
            icon: Icons.gallery,
            footerLink: {
              label: i18n._(msg`See all photos`),
              href: wikiArticleUrl(language, {
                kind: page.kind,
                handle: page.handle,
                tab: "Photos",
              }),
            },
            children: [
              h.div.pipe(css(photoStripStyle, cardBleedStyle)).children([
                ...photos.slice(0, PREVIEW_PHOTO_COUNT).map((photo) =>
                  h.img
                    .key(photo.key)
                    .attr("src", String(photo.src(300)))
                    .attr("alt", String(Option.getOrElse(photo.maybeCaption, () => "")))
                    .attr("loading", "lazy")
                    .pipe(css(photoThumbnailStyle)),
                ),
                ...(remaining > 0
                  ? [
                      h.a
                        .attr(
                          "href",
                          String(
                            wikiArticleUrl(language, {
                              kind: page.kind,
                              handle: page.handle,
                              tab: "Photos",
                            }),
                          ),
                        )
                        .pipe(css(morePhotosStyle))
                        .children([`+${remaining}`]),
                    ]
                  : []),
              ]),
            ],
          },
          h,
        ),
      ]
}

const contributionsPreview = (
  { model, language, page }: ArticleState,
  h: WikiArticleViewBuilder,
): View.Content<typeof Message.Type> => {
  const i18n = translatorFor(language)
  const { name, gender } = nameParts(page)

  return SectionCard.view(
    {
      title: i18n._(msg`Contributions`),
      icon: Icons.users,
      footerLink: {
        label: i18n._(msg`See contributions`),
        href: wikiArticleUrl(language, {
          kind: page.kind,
          handle: page.handle,
          tab: "Contributions",
        }),
      },
      children: [
        AppText.view(
          {
            element: "p",
            children: [
              i18n._(
                msg`${select(gender, { other: `Gororobas is collaborative: you can also suggest an edit to the page of ${name}.` })}`,
              ),
            ],
          },
          h,
        ),
        asyncView(
          {
            i18n,
            asyncData: model.contributorsAsyncData,
            loading: { label: i18n._(msg`Loading contributions`), shape: "rows", count: 2 },
            onData: (contributors) =>
              contributorList(
                {
                  contributors: contributors.slice(0, PREVIEW_CONTRIBUTOR_COUNT),
                  language,
                  size: "standard",
                },
                h,
              ),
          },
          h,
        ),
      ],
    },
    h,
  )
}

const formatMonth = (date: DateTime.Utc, language: SupportedLanguage): string =>
  DateTime.format(date, {
    locale: intlTags[language],
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })

type ContributorRowSize = "standard" | "large"

const contributorRow = (
  {
    contributor,
    language,
    size,
  }: Readonly<{
    contributor: WikiArticleContributor
    language: SupportedLanguage
    size: ContributorRowSize
  }>,
  h: WikiArticleViewBuilder,
): View.Content<typeof Message.Type> => {
  const i18n = translatorFor(language)
  const month = formatMonth(contributor.lastContributedAt, language)

  return ProfileRow.view(
    {
      profile: contributor.profile,
      language,
      size,
      trailing: [
        h.div.pipe(css(contributorCountStyle)).children([
          AppText.view(
            {
              element: "span",
              weight: "medium",
              children: [
                i18n._(
                  msg`${plural(contributor.revisionCount, { one: "# edit", other: "# edits" })}`,
                ),
              ],
            },
            h,
          ),
          AppText.view(
            {
              element: "span",
              appearance: "footnote",
              children: [i18n._(msg`in ${month}`)],
            },
            h,
          ),
        ]),
      ],
    },
    h,
  )
}

export const contributorList = (
  {
    contributors,
    language,
    size,
  }: Readonly<{
    contributors: ReadonlyArray<WikiArticleContributor>
    language: SupportedLanguage
    size: ContributorRowSize
  }>,
  h: WikiArticleViewBuilder,
): View.Content<typeof Message.Type> =>
  EffectArray.match(contributors, {
    onEmpty: () =>
      EmptyState.view(
        {
          icon: Icons.users,
          title: translatorFor(language)._(msg`No public contributions yet`),
          maybeDescription: Option.some(
            translatorFor(language)._(msg`How about being the first person to suggest an edit?`),
          ),
        },
        h,
      ),
    onNonEmpty: (shown) =>
      h.div
        .pipe(css(listStyle))
        .children(
          shown.map((contributor) =>
            h.div
              .key(contributor.profile.id)
              .children([contributorRow({ contributor, language, size }, h)]),
          ),
        ),
  })

const mapStyle = Style.make({ maxInlineSize: "24rem", marginInline: "auto" })

/** Where a gazetteer place lies: its outline, inside the place containing it. */
const placeMap = (
  { page, language }: Readonly<{ page: Page; language: SupportedLanguage }>,
  h: WikiArticleViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  if (page.kind !== "PLACE" || page.map === null) {
    return []
  }

  const { place, surroundings } = page.map

  return [
    SectionCard.view(
      {
        title: translatorFor(language)._(msg`Where it is`),
        icon: Icons.mapPoint,
        children: [
          h.div.pipe(css(mapStyle)).children([
            PlaceOutline.view(
              {
                geometry: place.geometry,
                boundingBox: place.boundingBox,
                label: place.name,
                i18n: translatorFor(language),
                ...Option.match(surroundings, {
                  onNone: () => ({}),
                  onSome: (outline) => ({
                    surroundings: {
                      geometry: outline.geometry,
                      boundingBox: outline.boundingBox,
                      label: outline.name,
                    },
                  }),
                }),
              },
              h,
            ),
          ]),
        ],
      },
      h,
    ),
  ]
}

/** One column on small screens, in reading order. Wide screens move the reader's own
 *  relationship to the article, and the people around it, into a sidebar. */
const layoutStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  rowGap: space[5],
}).pipe(
  Style.when(breakpoint.lg, {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) 22rem",
    alignItems: "start",
    columnGap: space[8],
  }),
)

/** The columns dissolve on small screens so their sections interleave by `order`. */
const columnStyle = Style.make({ display: "contents" }).pipe(
  Style.when(breakpoint.lg, { display: "flex", flexDirection: "column", rowGap: space[6] }),
)

const orderStyle = (order: number) => Style.make({ order })

const ordered = (
  {
    order,
    children,
  }: Readonly<{ order: number; children: ReadonlyArray<View.Content<typeof Message.Type>> }>,
  h: WikiArticleViewBuilder,
) => children.map((child) => h.div.pipe(css(orderStyle(order))).children([child]))

export const view = (
  {
    model,
    language,
    page,
    maybeToday,
    isSignedIn,
  }: ArticleState & Readonly<{ isSignedIn: boolean }>,
  h: WikiArticleViewBuilder,
): View.Content<typeof Message.Type> => {
  const { name, gender } = nameParts(page)
  const followersLabel = translatorFor(language)._(
    msg`${select(gender, { other: `Who follows ${name}` })}`,
  )

  return h.div.pipe(css(sectionsStyle, layoutStyle)).children([
    h.div.pipe(css(columnStyle)).children([
      ...ordered({ order: 1, children: hero({ model, language, page }, h) }, h),
      ...ordered(
        {
          order: 3,
          children: [Overview.view({ page, language }, h), ...placeMap({ page, language }, h)],
        },
        h,
      ),
      ...ordered({ order: 4, children: cultivars({ model, language, page }, h) }, h),
      ...ordered({ order: 4, children: ChildPlaces.view({ model, language, page }, h) }, h),
      ...ordered({ order: 6, children: ExternalData.editions({ model, language, page }, h) }, h),
      ...ordered({ order: 6, children: aboutContent({ page, language }, h) }, h),
      ...ordered(
        { order: 7, children: publicationsPreview({ model, language, page, maybeToday }, h) },
        h,
      ),
      ...ordered({ order: 8, children: related({ model, language }, h) }, h),
      ...ordered({ order: 9, children: photosPreview({ page, language }, h) }, h),
    ]),
    h.aside
      .attr("aria-label", String(followersLabel))
      .pipe(css(columnStyle))
      .children([
        ...ordered(
          { order: 2, children: [BookmarkPicker.view({ model, language, page, isSignedIn }, h)] },
          h,
        ),
        ...ordered(
          { order: 5, children: [bookmarkers({ model, language, page, maybeToday }, h)] },
          h,
        ),
        ...ordered(
          { order: 10, children: [contributionsPreview({ model, language, page, maybeToday }, h)] },
          h,
        ),
      ]),
  ])
}
