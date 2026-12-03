import { msg } from "@lingui/core/macro"
import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { View } from "effect/ui"

import { profileUrl } from "../../../app/route"
import type { ClientFailure } from "../../../lib/client-failure"
import { type Translator, translatorFor } from "../../../lib/translations"
import { EmptyState } from "../../../ui/empty-state"
import * as Icons from "../../../ui/icons"
import type { IconConfig } from "../../../ui/icons"
import { LoadingState } from "../../../ui/loading-state"
import { PublicationCard } from "../../../ui/publication-card"
import { RichText } from "../../../ui/rich-text"
import { SectionCard, cardBleedStyle } from "../../../ui/section-card"
import { focusRingDeclarations } from "../../../ui/styles/focus-ring"
import { breakpoint, fontWeight, radius, space, toneColors, tones } from "../../../ui/theme"
import { WikiArticleRow } from "../../../ui/wiki-article-row"
import type { ProfileViewBuilder } from "../composition"
import { Message } from "../message"
import { contributionSummary } from "./collections"
import {
  type ProfileState,
  asyncView,
  galleryPhotos,
  isEmptyData,
  listStyle,
  sectionsStyle,
} from "./shared"

const PREVIEW_PUBLICATION_COUNT = 4
const PREVIEW_PHOTO_COUNT = 6
const PREVIEW_BOOKMARK_COUNT = 8
const PREVIEW_CONTRIBUTION_COUNT = 4

/** One column on small screens; wide screens move what the profile follows into a sidebar. */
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

const columnStyle = Style.make({ display: "flex", flexDirection: "column", rowGap: space[5] }).pipe(
  Style.when(breakpoint.lg, { rowGap: space[6] }),
)

const carouselStyle = Style.make({
  display: "flex",
  gap: space[3],
  overflowX: "auto",
  scrollSnapType: "x mandatory",
  paddingBlockEnd: space[1],
})

const carouselItemStyle = Style.make({ flex: "0 0 min(22rem, 88%)", scrollSnapAlign: "start" })

const photoStripStyle = Style.make({ display: "flex", gap: space[3], overflowX: "auto" })

const photoThumbnailStyle = Style.make({
  flex: "0 0 auto",
  blockSize: "7rem",
  objectFit: "cover",
  borderRadius: radius.md,
  backgroundColor: tones.primary.ramp[300],
})

const morePhotosStyle = Style.make({
  display: "grid",
  placeItems: "center",
  flex: "0 0 auto",
  blockSize: "7rem",
  aspectRatio: "1",
  borderRadius: radius.md,
  backgroundColor: tones.primary.ramp[400],
  color: tones.neutral.ramp[700],
  fontWeight: fontWeight.semibold,
  outline: "none",
}).pipe(Style.when(When.focusVisible, focusRingDeclarations))

const bioStyle = Style.make({ color: toneColors.foreground })

const photoSkeletonStyle = Style.make({ flex: "0 0 auto", blockSize: "7rem", inlineSize: "auto" })
const chipSkeletonStyle = Style.make({ blockSize: "2.75rem", inlineSize: "8rem" })

const bookmarkChipsStyle = Style.make({ display: "flex", flexWrap: "wrap", gap: space[2] })

const bookmarkChipStyle = Style.make({
  display: "inline-flex",
  minInlineSize: 0,
  maxInlineSize: "100%",
})

/** A sample of one collection, linking to all of it; hidden once it's known to be empty. */
const sample = <A>(
  {
    title,
    loadingLabel,
    i18n,
    icon,
    asyncData,
    footerLink,
    loading,
    render,
  }: Readonly<{
    title: string
    loadingLabel: string
    i18n: Translator
    icon: (config?: IconConfig) => View.Content<typeof Message.Type>
    asyncData: AsyncResult.AsyncResult<
      Readonly<{ items: ReadonlyArray<A>; hasMore: boolean }>,
      ClientFailure
    >
    footerLink: Readonly<{ label: string; href: string }>
    /** What stands in while it loads, shaped like what it shows. */
    loading: View.Content<typeof Message.Type>
    render: (
      items: EffectArray.NonEmptyReadonlyArray<A>,
      hasMore: boolean,
    ) => View.Content<typeof Message.Type>
  }>,
  h: ProfileViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> =>
  isEmptyData(asyncData)
    ? []
    : [
        SectionCard.view(
          {
            title,
            icon,
            footerLink,
            children: [
              asyncView(
                {
                  i18n,
                  asyncData,
                  loading: { label: loadingLabel, skeleton: loading },
                  onData: ({ items, hasMore }) =>
                    EffectArray.match(items, {
                      onEmpty: () => View.text(""),
                      onNonEmpty: (nonEmpty) => render(nonEmpty, hasMore),
                    }),
                },
                h,
              ),
            ],
          },
          h,
        ),
      ]

const bio = (
  { page, language }: ProfileState,
  h: ProfileViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> =>
  page.bio === null
    ? []
    : [
        SectionCard.view(
          {
            title: translatorFor(language)._(msg({ message: "About", context: "profile bio" })),
            icon: Icons.user,
            children: [
              h.div
                .pipe(css(bioStyle))
                .children([
                  RichText.view({ document: page.bio, i18n: translatorFor(language) }, h),
                ]),
            ],
          },
          h,
        ),
      ]

const publications = (
  { model, language, page, maybeToday }: ProfileState,
  h: ProfileViewBuilder,
) => {
  const i18n = translatorFor(language)

  return sample(
    {
      i18n,
      title: i18n._(msg`Publications`),
      loadingLabel: i18n._(msg`Loading publications`),
      icon: Icons.clipboard,
      asyncData: model.publicationsAsyncData,
      footerLink: {
        label: i18n._(msg`All publications`),
        href: profileUrl(language, { handle: page.handle, tab: "Publications" }),
      },
      loading: h.div
        .pipe(css(carouselStyle, cardBleedStyle))
        .children([
          h.div.pipe(css(carouselItemStyle)).children([PublicationCard.skeleton(h)]),
          h.div.pipe(css(carouselItemStyle)).children([PublicationCard.skeleton(h)]),
        ]),
      render: (all) =>
        h.div.pipe(css(carouselStyle, cardBleedStyle)).children(
          all.slice(0, PREVIEW_PUBLICATION_COUNT).map((publication) =>
            h.div
              .key(publication.id)
              .pipe(css(carouselItemStyle))
              .children([PublicationCard.view({ language, publication, maybeToday }, h)]),
          ),
        ),
    },
    h,
  )
}

const photos = ({ model, language, page }: ProfileState, h: ProfileViewBuilder) => {
  const i18n = translatorFor(language)

  return sample(
    {
      i18n,
      title: i18n._(msg`Photos`),
      loadingLabel: i18n._(msg`Loading photos`),
      icon: Icons.gallery,
      asyncData: model.photosAsyncData,
      footerLink: {
        label: i18n._(msg`See all photos`),
        href: profileUrl(language, { handle: page.handle, tab: "Photos" }),
      },
      loading: h.div
        .pipe(css(photoStripStyle, cardBleedStyle))
        .children(
          EffectArray.makeBy(4, () =>
            LoadingState.bone({ shape: "tile", styles: [photoSkeletonStyle] }, h),
          ),
        ),
      render: (media, hasMore) => {
        const all = galleryPhotos({ media, language })
        const remaining = all.length - PREVIEW_PHOTO_COUNT

        return h.div.pipe(css(photoStripStyle, cardBleedStyle)).children([
          ...all.slice(0, PREVIEW_PHOTO_COUNT).map((photo) => {
            const { width, height } = Option.getOrElse(photo.maybeDimensions, () => ({
              width: 1,
              height: 1,
            }))

            return h.img
              .key(photo.key)
              .attr("src", String(photo.src(300)))
              .attr("alt", String(Option.getOrElse(photo.maybeCaption, () => "")))
              .attr("width", String(String(width)))
              .attr("height", String(String(height)))
              .attr("loading", "lazy")
              .style({ aspectRatio: `${width} / ${height}` })
              .pipe(css(photoThumbnailStyle))
          }),
          ...(remaining > 0 || hasMore
            ? [
                h.a
                  .attr(
                    "href",
                    String(profileUrl(language, { handle: page.handle, tab: "Photos" })),
                  )
                  .pipe(css(morePhotosStyle))
                  .children(hasMore ? [Icons.arrowRight({ size: "md" })] : [`+${remaining}`]),
              ]
            : []),
        ])
      },
    },
    h,
  )
}

/** What the profile saved, quieter than what it shares: a line of names to browse. */
const bookmarks = ({ model, language, page }: ProfileState, h: ProfileViewBuilder) => {
  const i18n = translatorFor(language)

  return page.areBookmarksVisible
    ? sample(
        {
          i18n,
          title: i18n._(msg({ message: "Saved", context: "profile collection" })),
          loadingLabel: i18n._(msg`Loading saved articles`),
          icon: Icons.bookmark,
          asyncData: model.bookmarksAsyncData,
          footerLink: {
            label: i18n._(msg`See everything saved`),
            href: profileUrl(language, { handle: page.handle, tab: "Bookmarks" }),
          },
          loading: h.div
            .pipe(css(bookmarkChipsStyle))
            .children(
              EffectArray.makeBy(4, () =>
                LoadingState.bone({ shape: "pill", styles: [chipSkeletonStyle] }, h),
              ),
            ),
          render: (all) =>
            h.div.pipe(css(bookmarkChipsStyle)).children(
              all.slice(0, PREVIEW_BOOKMARK_COUNT).map((bookmark) =>
                h.span
                  .key(bookmark.article.id)
                  .pipe(css(bookmarkChipStyle))
                  .children([WikiArticleRow.chip({ article: bookmark.article, language }, h)]),
              ),
            ),
        },
        h,
      )
    : []
}

const contributions = ({ model, language, page }: ProfileState, h: ProfileViewBuilder) => {
  const i18n = translatorFor(language)

  return sample(
    {
      i18n,
      title: i18n._(msg`In the encyclopedia`),
      loadingLabel: i18n._(msg`Loading contributions`),
      icon: Icons.encyclopedia,
      asyncData: model.contributionsAsyncData,
      footerLink: {
        label: i18n._(msg`All contributions`),
        href: profileUrl(language, { handle: page.handle, tab: "Contributions" }),
      },
      loading: LoadingState.bones({ shape: "rows", count: 2 }, h),
      render: (all) =>
        h.div.pipe(css(listStyle)).children(
          all.slice(0, PREVIEW_CONTRIBUTION_COUNT).map((contribution) =>
            h.div.key(contribution.article.id).children([
              WikiArticleRow.view(
                {
                  article: contribution.article,
                  language,
                  maybeSubtitle: Option.some(contributionSummary({ ...contribution, i18n })),
                },
                h,
              ),
            ]),
          ),
        ),
    },
    h,
  )
}

/** Once everything has loaded empty and there's no bio, one message replaces the sections. */
const isEmptyProfile = ({ model, page }: ProfileState): boolean =>
  page.bio === null &&
  isEmptyData(model.publicationsAsyncData) &&
  isEmptyData(model.photosAsyncData) &&
  (!page.areBookmarksVisible || isEmptyData(model.bookmarksAsyncData)) &&
  isEmptyData(model.contributionsAsyncData)

/** A sample of everything the profile shares, each linking to its tab. */
export const view = (
  state: ProfileState,
  h: ProfileViewBuilder,
): View.Content<typeof Message.Type> => {
  const i18n = translatorFor(state.language)
  const { name } = state.page

  return isEmptyProfile(state)
    ? h.div.pipe(css(sectionsStyle)).children([
        EmptyState.view(
          {
            icon: Icons.sprout,
            title: i18n._(msg`${name} hasn't shared anything here yet`),
            maybeDescription: Option.some(
              i18n._(
                msg`Publications, photos and saved articles show up here as soon as they're shared.`,
              ),
            ),
            size: "roomy",
          },
          h,
        ),
      ])
    : h.div.pipe(css(sectionsStyle, layoutStyle)).children([
        h.div
          .pipe(css(columnStyle))
          .children([...bio(state, h), ...publications(state, h), ...photos(state, h)]),
        h.aside
          .attr("aria-label", String(i18n._(msg`What ${name} follows`)))
          .pipe(css(columnStyle))
          .children([...contributions(state, h), ...bookmarks(state, h)]),
      ])
}
