import type { SupportedLanguage } from "@gororobas/domain/common/enums"
import { InformationVisibility } from "@gororobas/domain/common/enums"
import {
  type GazetteerPlace,
  gazetteerPlaceLabel,
  type GazetteerPlaceSummary,
} from "@gororobas/domain/places/domain"
import { type ElevationInMeters, ProfileLocationData } from "@gororobas/domain/profiles/locations"
import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { Style, When } from "@pleat/core"
import { css } from "@pleat/ui"
import { cssClass } from "@pleat/ui"
import { Predicate } from "effect"
import { DateTime, Array as EffectArray, Option } from "effect"
import * as Length from "effect-units/Length"
import { View } from "effect/ui"
import { Combobox } from "effect/ui/kit"

import { wikiArticleUrl } from "../../../../app/route"
import { type LanguageInputs, intlTags } from "../../../../lib/language"
import { matchLoaded } from "../../../../lib/load-result"
import { formatPartialDate } from "../../../../lib/partial-dates"
import { type Translator, translatorFor } from "../../../../lib/translations"
import { informationVisibilityLabels } from "../../../../lib/vocabulary"
import { AppButton } from "../../../../ui/app-button"
import { AppField } from "../../../../ui/app-field"
import { AppInput } from "../../../../ui/app-input"
import { textControlStyle } from "../../../../ui/app-input/view"
import { AppText } from "../../../../ui/app-text"
import { chipStyle } from "../../../../ui/chip/view"
import * as Icons from "../../../../ui/icons"
import type { IconConfig } from "../../../../ui/icons"
import { OptionCards } from "../../../../ui/option-cards"
import * as PlaceOutline from "../../../../ui/place-outline/view"
import { SectionCard } from "../../../../ui/section-card"
import { focusRingDeclarations } from "../../../../ui/styles/focus-ring"
import {
  borderWidth,
  breakpoint,
  duration,
  fontSize,
  layer,
  radius,
  space,
  toneColors,
  tones,
} from "../../../../ui/theme"
import {
  CONFIRM_DELETE_BUTTON_ID,
  entryMenuButtonId,
  FREE_TEXT_INPUT_ID,
  ProfileLocationsEditorComposition,
  type ProfileLocationsEditorViewBuilder,
  placeFieldId,
} from "./composition"
import { DateField, Message } from "./message"
import type { Form, FormError, Model } from "./model"

type ViewMessage = typeof Message.Type

const LocationPlace = ProfileLocationData.fields.place

/** Month names in the reader's language, January first. */
const monthNames = (language: SupportedLanguage): ReadonlyArray<string> => {
  const formatMonth = DateTime.format({
    locale: intlTags[language],
    month: "long",
    timeZone: "UTC",
  })

  return EffectArray.makeBy(12, (index) =>
    formatMonth(DateTime.makeUnsafe({ year: 2000, month: index + 1, day: 1 })),
  )
}

const visibilityIcons: Readonly<
  Record<InformationVisibility, (config?: IconConfig) => View.Content<typeof Message.Type>>
> = {
  PUBLIC: Icons.globe,
  COMMUNITY: Icons.usersGroup,
  PRIVATE: Icons.lock,
}

const visibilityDescriptions: Readonly<Record<InformationVisibility, MessageDescriptor>> = {
  PUBLIC: msg`Anyone. If it's the most recent, it shows on your profile.`,
  COMMUNITY: msg`Only people in the Gororobas community.`,
  PRIVATE: msg`Only you. It helps Gororobas show you what's relevant.`,
}

const deviceLookupMessages: Readonly<Record<Form["deviceLookup"], MessageDescriptor | null>> = {
  Idle: null,
  Locating: msg`Looking for the municipality you're in…`,
  Unavailable: msg`We couldn't get the device's location. Check that the browser has permission, or search for the place by name.`,
  OutsideGazetteer: msg`We don't have a map of this region yet. Search for the place by name or describe where you are.`,
}

const formErrorMessages: Readonly<Record<FormError, MessageDescriptor>> = {
  PlaceLoadFailed: msg`Couldn't load this place. Try again.`,
  StartYearMissing: msg`Enter the start year.`,
  StartYearInvalid: msg`The start year needs four digits, like 2024.`,
  EndYearMissing: msg`Enter the end year.`,
  EndYearInvalid: msg`The end year needs four digits, like 2024.`,
  FreeTextMissing: msg`Describe where you are.`,
  PlaceMissing: msg`Choose a place from the list or use the device's location.`,
  EndBeforeStart: msg`The end can't come before the start.`,
  SaveFailed: msg`Couldn't save the place. Try again.`,
}

// LAYOUT

const stackStyle = Style.make({ display: "grid", rowGap: space[3] })
const tightStackStyle = Style.make({ display: "grid", rowGap: space[1] })

const rowStyle = Style.make({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space[2],
})

/** Where entries, the new-place form and the empty state sit: raised from the section. */
const surfaceStyle = Style.make({
  borderRadius: radius.lg,
  borderStyle: "solid",
  borderWidth: borderWidth.hairline,
  borderColor: tones.neutral.shade[200],
  backgroundColor: tones.neutral.shade[100],
})

const status = (text: string, h: ProfileLocationsEditorViewBuilder) =>
  AppText.view(
    {
      element: "p",
      appearance: "footnote",
      isMuted: true,
      attributes: { role: "status", "aria-live": "polite" },
      children: [text],
    },
    h,
  )

const alert = (text: string, h: ProfileLocationsEditorViewBuilder) =>
  AppText.view(
    {
      element: "p",
      appearance: "footnote",
      tone: "destructive",
      attributes: { role: "alert" },
      children: [text],
    },
    h,
  )

const muted = (text: string, h: ProfileLocationsEditorViewBuilder) =>
  AppText.view({ element: "p", appearance: "footnote", isMuted: true, children: [text] }, h)

const period = ({
  location,
  language,
  i18n,
}: Readonly<{
  location: ProfileLocationData
  language: SupportedLanguage
  i18n: Translator
}>): string | null => {
  const start = location.startDate === null ? null : formatPartialDate(location.startDate, language)
  const end = location.endDate === null ? null : formatPartialDate(location.endDate, language)
  if (start !== null && end !== null) return `${start} – ${end}`
  if (start !== null) return i18n._(msg`Since ${start}`)
  if (end !== null) return i18n._(msg`Until ${end}`)
  return null
}

const formatElevation = (elevation: ElevationInMeters, language: SupportedLanguage) =>
  `${Length.inMeters(elevation).toLocaleString(intlTags[language])} m`

// TIMELINE

const RAIL_WIDTH = space[6]

const encodeSvg = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`

/** One period of the dashed trail; it repeats down the rail, so its ends meet in the middle. */
const TRAIL_MASK = encodeSvg(
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="48" viewBox="0 0 16 48"><path d="M8 0C14 8 14 16 8 24S2 40 8 48" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-dasharray="4 5"/></svg>`,
)

const trailColor = tones.primary.shade[700]

// NOTE: The trail is drawn by the list itself, behind the markers, so it runs unbroken whatever
// each entry's height. Its arrow points at the present: entries go from oldest to latest.
const timelineStyle = Style.make({
  position: "relative",
  display: "grid",
  rowGap: space[4],
  margin: 0,
  padding: 0,
  paddingBlockEnd: space[5],
  listStyle: "none",
}).pipe(
  Style.when(When.before, {
    content: '""',
    position: "absolute",
    insetBlockStart: space[8],
    insetBlockEnd: space[2],
    insetInlineStart: 0,
    inlineSize: RAIL_WIDTH,
    backgroundColor: trailColor,
    maskImage: TRAIL_MASK,
    maskRepeat: "repeat-y",
    maskPosition: "center top",
    maskSize: `${space[4]} ${space[10]}`,
  }),
  Style.when(When.after, {
    content: '""',
    position: "absolute",
    insetBlockEnd: space[2],
    insetInlineStart: `calc((${RAIL_WIDTH} - ${space[3]}) / 2)`,
    inlineSize: space[3],
    blockSize: space[3],
    borderInlineEnd: `${borderWidth.strong} solid ${trailColor}`,
    borderBlockEnd: `${borderWidth.strong} solid ${trailColor}`,
    transform: "rotate(45deg)",
  }),
)

const stopStyle = Style.make({
  display: "grid",
  gridTemplateColumns: `${RAIL_WIDTH} minmax(0, 1fr)`,
  columnGap: space[3],
})

const markerStyle = Style.make({
  position: "relative",
  alignSelf: "center",
  justifySelf: "center",
  inlineSize: space[4],
  blockSize: space[4],
  borderRadius: radius.full,
  border: `${borderWidth.strong} solid ${trailColor}`,
  // Hides the trail behind the ring.
  backgroundColor: toneColors.backgroundCard,
})

const currentMarkerStyle = Style.make({ backgroundColor: trailColor })

// NOTE: Small screens give the details the card's full width, under the outline and actions:
// chips don't wrap their text, and beside the outline they'd overflow.
const entryStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr)",
  gridTemplateAreas: '"thumbnail actions" "body body"',
  alignItems: "start",
  columnGap: space[3],
  rowGap: space[3],
  padding: space[3],
  transitionProperty: "opacity",
  transitionDuration: duration.moderate,
}).pipe(
  Style.when(breakpoint.sm, {
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
    gridTemplateAreas: '"thumbnail body actions"',
    columnGap: space[4],
  }),
)

const deletingEntryStyle = Style.make({ opacity: 0.55 })

const thumbnailSize = Style.make({ inlineSize: space[12] }).pipe(
  Style.when(breakpoint.sm, { inlineSize: `calc(${space[12]} + ${space[6]})` }),
)

const placeholderThumbnailStyle = Style.make({
  display: "grid",
  placeItems: "center",
  aspectRatio: "1",
  borderRadius: radius.md,
  backgroundColor: tones.neutral.shade[200],
  color: tones.primary.ramp[500],
})

const entryBodyStyle = Style.make({
  gridArea: "body",
  display: "grid",
  rowGap: space[2],
  alignContent: "center",
  minBlockSize: "100%",
})

const entryActionsStyle = Style.make({
  gridArea: "actions",
  justifySelf: "end",
  display: "flex",
  gap: space[2],
})

const entryThumbnailStyle = Style.make({ gridArea: "thumbnail" })

const iconButtonStyle = Style.make({
  backgroundColor: tones.neutral.shade[200],
  borderColor: tones.neutral.shade[300],
})

const confirmationStyle = Style.make({
  gridColumn: "1 / -1",
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[3],
  paddingBlockStart: space[3],
  borderBlockStart: `${borderWidth.hairline} solid ${tones.neutral.shade[200]}`,
})

const metaChipStyle = Style.make({ gap: space[2] })

const metaChip = (
  {
    icon,
    label,
    background,
  }: Readonly<{
    icon: (config?: IconConfig) => View.Content<typeof Message.Type>
    label: string
    background: "neutral" | "primary" | "accent"
  }>,
  h: ProfileLocationsEditorViewBuilder,
) =>
  h.span
    .pipe(
      css(
        chipStyle({ appearance: "tag" }),
        metaChipStyle,
        background === "neutral"
          ? Style.make({ backgroundColor: tones.neutral.shade[200], color: toneColors.foreground })
          : Style.make({
              backgroundColor: tones[background].ramp[background === "primary" ? 500 : 400],
              color: tones.neutral.ramp[950],
            }),
      ),
    )
    .children([icon({ size: "sm" }), label])

const visibilityBackground: Readonly<
  Record<InformationVisibility, "neutral" | "primary" | "accent">
> = { PUBLIC: "primary", COMMUNITY: "accent", PRIVATE: "neutral" }

// NOTE: A native popover opens and closes without a model for every entry, and closes on outside
// clicks and Escape. Where anchor positioning is supported it opens under its button; elsewhere it
// keeps the browser's centered placement.
const menuStyle = Style.make({
  minInlineSize: "12rem",
  padding: space[1],
  border: `${borderWidth.hairline} solid ${tones.neutral.shade[300]}`,
  borderRadius: radius.md,
  backgroundColor: toneColors.backgroundCard,
  color: toneColors.foreground,
}).pipe(
  Style.when(When.supports("(anchor-name: --menu)"), {
    inset: "auto",
    marginBlock: space[1],
    positionArea: "block-end span-inline-start",
    positionTryFallbacks: "flip-block, flip-inline",
  }),
)

const menuItemStyle = Style.make({
  display: "flex",
  alignItems: "center",
  gap: space[2],
  inlineSize: "100%",
  paddingBlock: space[2],
  paddingInline: space[3],
  border: 0,
  borderRadius: radius.sm,
  background: "none",
  color: "inherit",
  font: "inherit",
  fontSize: fontSize.footnote,
  textAlign: "start",
  textDecoration: "none",
  cursor: "pointer",
  outline: "none",
}).pipe(
  Style.when(When.hover, { backgroundColor: tones.neutral.shade[100] }),
  Style.when(When.focusVisible, { backgroundColor: tones.neutral.shade[100] }),
)

const destructiveMenuItemStyle = Style.make({ color: tones.destructive.emphasis })

const entryMenu = (
  {
    language,
    location,
    title,
  }: Readonly<{
    language: SupportedLanguage
    location: ProfileLocationData
    title: string
  }>,
  h: ProfileLocationsEditorViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const id = `profile-locations-editor-menu-${location.id}`
  const anchor = `--${id}`
  const i18n = translatorFor(language)

  return [
    AppButton.view(
      {
        mode: "outline",
        size: "sm",
        ariaLabel: i18n._(msg`More actions for ${title}`),
        styles: [iconButtonStyle, Style.make({ anchorName: anchor })],
        attributes: { id: String(entryMenuButtonId(location.id)), popovertarget: String(id) },
        children: [Icons.dotsVertical({ size: "sm", styles: [Style.make({ rotate: "90deg" })] })],
      },
      h,
    ),
    h.div
      .id(id)
      .attr("popover", "auto")
      .pipe(css(menuStyle, Style.make({ positionAnchor: anchor })))
      .children([
        ...(LocationPlace.guards.KnownPlace(location.place)
          ? [
              h.a
                .attr(
                  "href",
                  String(
                    wikiArticleUrl(language, {
                      kind: "PLACE",
                      handle: location.place.placeHandle,
                    }),
                  ),
                )
                .pipe(css(menuItemStyle))
                .children([Icons.mapPoint({ size: "sm" }), i18n._(msg`See the place's page`)]),
            ]
          : []),
        h.button
          .attr("type", "button")
          .attr("popovertarget", String(id))
          .attr("popovertargetaction", "hide")
          .on("click", Message.ClickedDeleteLocation({ id: location.id }))
          .pipe(css(menuItemStyle, destructiveMenuItemStyle))
          .children([Icons.trash({ size: "sm" }), i18n._(msg`Remove from the itinerary`)]),
      ]),
  ]
}

const thumbnail = (
  { place, i18n }: Readonly<{ place: ProfileLocationData["place"]; i18n: Translator }>,
  h: ProfileLocationsEditorViewBuilder,
): View.Content<typeof Message.Type> =>
  h.div.pipe(css(thumbnailSize, entryThumbnailStyle)).children(
    LocationPlace.guards.KnownPlace(place) && place.gazetteerPlace !== null
      ? [
          PlaceOutline.view(
            {
              geometry: place.gazetteerPlace.geometry,
              boundingBox: place.gazetteerPlace.boundingBox,
              label: place.gazetteerPlace.name,
              i18n,
            },
            h,
          ),
        ]
      : [
          h.div
            .attr("aria-hidden", "true")
            .pipe(css(placeholderThumbnailStyle))
            .children([
              (LocationPlace.guards.FreeText(place) ? Icons.signpost : Icons.mapPoint)({
                size: "lg",
                mode: "duotone",
              }),
            ]),
        ],
  )

const entryTitle = (place: ProfileLocationData["place"]) =>
  LocationPlace.match(place, {
    FreeText: ({ text }) => text,
    KnownPlace: ({ gazetteerPlace, placeName }) =>
      gazetteerPlace === null ? placeName : gazetteerPlaceLabel(gazetteerPlace),
  })

const entryView = (
  {
    language,
    location,
    isLatest,
    isDeleting,
    isConfirmingDelete,
  }: Readonly<{
    language: SupportedLanguage
    location: ProfileLocationData
    isLatest: boolean
    isDeleting: boolean
    isConfirmingDelete: boolean
  }>,
  h: ProfileLocationsEditorViewBuilder,
): View.Content<typeof Message.Type> => {
  const place = location.place
  const title = entryTitle(place)
  const i18n = translatorFor(language)
  const maybePeriod = Option.fromNullishOr(period({ location, language, i18n }))
  const isOnProfile = isLatest && location.visibility === "PUBLIC"

  return h.article
    .attr("aria-label", title)
    .attr("aria-busy", isDeleting ? "true" : undefined)
    .pipe(css(surfaceStyle, entryStyle, isDeleting && deletingEntryStyle))
    .children([
      thumbnail({ place, i18n }, h),
      h.div.pipe(css(entryBodyStyle)).children([
        h.div.pipe(css(tightStackStyle)).children([
          AppText.view(
            {
              element: "h3",
              appearance: "regular",
              weight: "semibold",
              lineHeight: "tight",
              children: [title],
            },
            h,
          ),
          ...(LocationPlace.guards.KnownPlace(place) && place.label !== null
            ? [muted(place.label, h)]
            : []),
        ]),
        h.div.pipe(css(rowStyle)).children([
          ...Option.toArray(
            Option.map(maybePeriod, (label) =>
              metaChip({ icon: Icons.calendar, label, background: "neutral" }, h),
            ),
          ),
          metaChip(
            {
              icon: visibilityIcons[location.visibility],
              label: i18n._(informationVisibilityLabels[location.visibility]),
              background: visibilityBackground[location.visibility],
            },
            h,
          ),
          ...(isOnProfile
            ? [
                metaChip(
                  { icon: Icons.user, label: i18n._(msg`On your profile`), background: "neutral" },
                  h,
                ),
              ]
            : []),
        ]),
        ...(isLatest && !isOnProfile
          ? [
              muted(
                i18n._(
                  msg`Your profile doesn't show a place right now, because the most recent one isn't public.`,
                ),
                h,
              ),
            ]
          : []),
      ]),
      h.div.pipe(css(entryActionsStyle)).children([
        AppButton.view(
          {
            mode: "outline",
            size: "sm",
            ariaLabel: i18n._(msg`Edit ${title}`),
            title: i18n._(msg`Edit`),
            isDisabled: isDeleting,
            styles: [iconButtonStyle],
            onClick: Message.ClickedEditLocation({ id: location.id }),
            children: [Icons.pen({ size: "sm" })],
          },
          h,
        ),
        ...entryMenu({ language, location, title }, h),
      ]),
      ...(isConfirmingDelete || isDeleting
        ? [
            h.div
              .attr("role", "group")
              .pipe(css(confirmationStyle))
              .children([
                AppText.view(
                  {
                    element: "p",
                    appearance: "footnote",
                    weight: "medium",
                    children: [i18n._(msg`Remove this place from your itinerary?`)],
                  },
                  h,
                ),
                h.div.pipe(css(rowStyle)).children([
                  AppButton.view(
                    {
                      mode: "outline",
                      size: "sm",
                      isDisabled: isDeleting,
                      onClick: Message.CancelledDeleteLocation(),
                      children: [i18n._(msg`Keep`)],
                    },
                    h,
                  ),
                  AppButton.view(
                    {
                      size: "sm",
                      tone: "destructive",
                      isDisabled: isDeleting,
                      attributes: { id: String(CONFIRM_DELETE_BUTTON_ID) },
                      onClick: Message.ConfirmedDeleteLocation({ id: location.id }),
                      children: [
                        Icons.trash({ size: "sm" }),
                        isDeleting ? i18n._(msg`Removing…`) : i18n._(msg`Remove`),
                      ],
                    },
                    h,
                  ),
                ]),
              ]),
          ]
        : []),
    ])
}

const stop = (
  {
    key,
    isCurrent,
    content,
  }: Readonly<{
    key: string
    isCurrent: boolean
    content: View.Content<typeof Message.Type>
  }>,
  h: ProfileLocationsEditorViewBuilder,
): View.Content<typeof Message.Type> =>
  h.li
    .key(key)
    .pipe(css(stopStyle))
    .children([
      h.span
        .attr("aria-hidden", "true")
        .pipe(css(markerStyle, ...(isCurrent ? [currentMarkerStyle] : []))),
      content,
    ])

const timeline = (
  { model, language }: Readonly<{ model: Model; language: SupportedLanguage }>,
  h: ProfileLocationsEditorViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const i18n = translatorFor(language)

  return matchLoaded(model.locations, {
    onEmpty: () => [status(i18n._(msg`Loading your places…`), h)],
    onFailure: () => [alert(i18n._(msg`Couldn't load your places. Try again in a moment.`), h)],
    onData: (locations) => timelineEntries({ model, language, locations }, h),
  })
}

const emptyStateStyle = Style.make({
  display: "grid",
  justifyItems: "center",
  rowGap: space[2],
  padding: space[6],
  textAlign: "center",
  borderStyle: "dashed",
})

const timelineEntries = (
  {
    model,
    language,
    locations,
  }: Readonly<{
    model: Model
    language: SupportedLanguage
    locations: ReadonlyArray<ProfileLocationData>
  }>,
  h: ProfileLocationsEditorViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const maybeEditingId = Option.flatMap(model.maybeForm, (form) => form.maybeEditingId)
  const i18n = translatorFor(language)

  return [
    ...Option.toArray(
      Option.map(model.maybeListError, () => alert(i18n._(msg`Couldn't remove it. Try again.`), h)),
    ),
    ...EffectArray.match(locations, {
      onEmpty: () =>
        Option.isSome(model.maybeForm)
          ? []
          : [
              h.div.pipe(css(surfaceStyle, emptyStateStyle)).children([
                Icons.signpost({ size: "lg", mode: "duotone", tone: "primary" }),
                AppText.view(
                  {
                    element: "p",
                    weight: "medium",
                    children: [i18n._(msg`Your itinerary is still empty.`)],
                  },
                  h,
                ),
                muted(
                  i18n._(
                    msg`Tell where you grow, where you've lived or where you're passing through.`,
                  ),
                  h,
                ),
              ]),
            ],
      // Listed from latest to oldest; the trail reads from oldest to the present.
      onNonEmpty: (entries) => {
        const latestId = EffectArray.headNonEmpty(entries).id

        return [
          h.ol
            .attr("aria-label", String(i18n._(msg`Your places, from oldest to most recent`)))
            .pipe(css(timelineStyle))
            .children(
              EffectArray.reverse(entries).map((location) =>
                stop(
                  {
                    key: location.id,
                    isCurrent: location.id === latestId && location.endDate === null,
                    content: Option.match(
                      Option.filter(model.maybeForm, () =>
                        Option.contains(maybeEditingId, location.id),
                      ),
                      {
                        onNone: () =>
                          entryView(
                            {
                              language,
                              location,
                              isLatest: location.id === latestId,
                              isDeleting: Option.contains(model.maybeDeletingId, location.id),
                              isConfirmingDelete: Option.contains(
                                model.maybeConfirmingDeleteId,
                                location.id,
                              ),
                            },
                            h,
                          ),
                        onSome: (form) => formView({ model, form, language }, h),
                      },
                    ),
                  },
                  h,
                ),
              ),
            ),
        ]
      },
    }),
  ]
}

// FORM

const formStyle = Style.make({
  display: "grid",
  rowGap: space[6],
  padding: space[4],
}).pipe(Style.when(breakpoint.sm, { padding: space[5] }))

const formHeaderStyle = Style.make({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[3],
})

const fieldsetStyle = Style.make({
  display: "grid",
  rowGap: space[3],
  minInlineSize: 0,
  border: "none",
  margin: 0,
  padding: 0,
})

const legend = (text: string, h: ProfileLocationsEditorViewBuilder) =>
  h.legend
    .pipe(css(Style.make({ padding: 0, marginBlockEnd: space[3] })))
    .children([
      AppText.view(
        { element: "span", appearance: "regular", weight: "semibold", children: [text] },
        h,
      ),
    ])

const textInput = (
  config: Readonly<{
    id: string
    label: string
    value: string
    placeholder?: string
    description?: string
    maxLength?: number
    onInput: (value: string) => typeof Message.Type
  }>,
  h: ProfileLocationsEditorViewBuilder,
) =>
  AppField.view(
    {
      label: config.label,
      labelAttributes: { for: String(config.id) },
      ...(config.description === undefined ? {} : { description: config.description }),
      control: AppInput.view<ViewMessage>(
        {
          input: h.input
            .id(config.id)
            .value(config.value)
            .on("input", ({ value }) => config.onInput(value))
            .attr("placeholder", config.placeholder)
            .attr("maxlength", String(config.maxLength)),
        },
        h,
      ),
    },
    h,
  )

// DATES

const dateRowStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 6rem",
  gap: space[2],
})

const datesStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))",
  gap: space[4],
})

const dateInputs = (
  config: Readonly<{
    language: SupportedLanguage
    i18n: Translator
    label: string
    year: string
    month: string
    yearField: DateField
    monthField: DateField
  }>,
  h: ProfileLocationsEditorViewBuilder,
) =>
  h.div
    .attr("role", "group")
    .attr("aria-label", String(config.label))
    .pipe(css(tightStackStyle))
    .children([
      AppText.view(
        { element: "span", appearance: "footnote", weight: "medium", children: [config.label] },
        h,
      ),
      h.div.pipe(css(dateRowStyle)).children([
        h.select
          .attr("aria-label", String(config.i18n._(msg`Month (${config.label})`)))
          .on("change", (event) =>
            ((value) => Message.UpdatedDate({ field: config.monthField, value }))(event.value),
          )
          .pipe(css(textControlStyle))
          .children([
            h.option
              .attr("value", "")
              .attr("selected", config.month === "" ? "" : undefined)
              .children([config.i18n._(msg`Month (optional)`)]),
            ...monthNames(config.language).map((month, index) =>
              h.option
                .attr("value", String(index + 1))
                .attr("selected", config.month === String(index + 1) ? "" : undefined)
                .children([month]),
            ),
          ]),
        AppInput.view<ViewMessage>(
          {
            input: h.input
              .attr("aria-label", config.i18n._(msg`Year (${config.label})`))
              .value(config.year)
              .attr("placeholder", config.i18n._(msg`Year`))
              .attr("inputmode", "numeric")
              .attr("maxlength", "4")
              .attr("autocomplete", "off")
              .on("input", ({ value }) =>
                ((value) => Message.UpdatedDate({ field: config.yearField, value }))(value),
              ),
          },
          h,
        ),
      ]),
    ])

const checkboxLabelStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  gap: space[2],
  inlineSize: "fit-content",
  cursor: "pointer",
  fontSize: fontSize.footnote,
})

const checkboxStyle = Style.make({
  inlineSize: space[5],
  blockSize: space[5],
  margin: 0,
  accentColor: tones.primary.ramp[500],
  cursor: "pointer",
}).pipe(Style.when(When.focusVisible, focusRingDeclarations))

type FormInputs = Readonly<{ form: Form; language: SupportedLanguage; i18n: Translator }>

const datesFieldset = (
  { form, language, i18n }: FormInputs,
  h: ProfileLocationsEditorViewBuilder,
) =>
  h.fieldset.pipe(css(fieldsetStyle)).children([
    legend(i18n._(msg`When`), h),
    h.div.pipe(css(datesStyle)).children([
      dateInputs(
        {
          language,
          i18n,
          label: i18n._(msg`Since`),
          year: form.startYear,
          month: form.startMonth,
          yearField: "startYear",
          monthField: "startMonth",
        },
        h,
      ),
      ...(form.isOngoing
        ? []
        : [
            dateInputs(
              {
                language,
                i18n,
                label: i18n._(msg`Until`),
                year: form.endYear,
                month: form.endMonth,
                yearField: "endYear",
                monthField: "endMonth",
              },
              h,
            ),
          ]),
    ]),
    AppText.view(
      {
        element: "label",
        appearance: "footnote",
        styles: [checkboxLabelStyle],
        children: [
          h.input
            .attr("type", "checkbox")
            .attr("checked", form.isOngoing ? "" : undefined)
            .on("click", Message.ToggledOngoing({ isOngoing: !form.isOngoing }))
            .pipe(css(checkboxStyle)),
          i18n._(msg`I'm still in this place`),
        ],
      },
      h,
    ),
    muted(i18n._(msg`Dates are optional, and the year is enough.`), h),
  ])

// VISIBILITY

const visibilityFieldset = ({ form, i18n }: FormInputs, h: ProfileLocationsEditorViewBuilder) =>
  h.fieldset.pipe(css(fieldsetStyle)).children([
    legend(i18n._(msg`Who can see it`), h),
    OptionCards.view(
      {
        name: "profile-locations-editor-visibility",
        options: InformationVisibility.literals.map((visibility) => ({
          value: visibility,
          label: i18n._(informationVisibilityLabels[visibility]),
          description: i18n._(visibilityDescriptions[visibility]),
          icon: visibilityIcons[visibility],
          isSelected: form.visibility === visibility,
          onSelect: Message.ChoseVisibility({ visibility }),
        })),
      },
      h,
    ),
  ])

// PLACE

const comboboxWrapperStyle = Style.make({ position: "relative", inlineSize: "100%" })

const comboboxItemsStyle = Style.make({
  inlineSize: "var(--anchor-width)",
  maxBlockSize: "18rem",
  overflowY: "auto",
  borderRadius: radius.md,
  borderStyle: "solid",
  borderWidth: borderWidth.hairline,
  borderColor: tones.neutral.shade[300],
  backgroundColor: toneColors.backgroundCard,
  zIndex: layer.overlay,
  outline: "none",
})

const comboboxItemClassName = cssClass(
  Style.make({
    display: "grid",
    paddingBlock: space[2],
    paddingInline: space[3],
    cursor: "pointer",
  }).pipe(Style.when(When.highlighted, { backgroundColor: tones.primary.shade[100] })),
)

const comboboxBackdropStyle = Style.make({ position: "fixed", inset: 0, zIndex: 0 })

const placeItemStyle = Style.make({ display: "grid", rowGap: space[1] })

const previewStyle = Style.make({
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr)",
  alignItems: "center",
  gap: space[3],
  padding: space[3],
  borderRadius: radius.md,
  backgroundColor: toneColors.backgroundCard,
})

/** The place's name over its hierarchy, so places with the same name tell apart. */
const placeItem = (
  { place, i18n }: Readonly<{ place: GazetteerPlaceSummary; i18n: Translator }>,
  h: ProfileLocationsEditorViewBuilder,
): View.Content<typeof Message.Type> =>
  h.div.pipe(css(placeItemStyle)).children([
    AppText.view(
      { element: "span", appearance: "regular", weight: "medium", children: [place.name] },
      h,
    ),
    AppText.view(
      {
        element: "span",
        appearance: "footnote",
        isMuted: true,
        children: [
          [
            ...(place.matchedName === null ? [] : [i18n._(msg`includes ${place.matchedName}`)]),
            ...place.ancestors.map((ancestor) => ancestor.name),
          ].join(" · "),
        ],
      },
      h,
    ),
  ])

const placePreview = (
  { place, form, language, i18n }: FormInputs & Readonly<{ place: GazetteerPlace }>,
  h: ProfileLocationsEditorViewBuilder,
): View.Content<typeof Message.Type> =>
  h.div.pipe(css(previewStyle)).children([
    h.div
      .pipe(css(thumbnailSize))
      .children([
        PlaceOutline.view(
          { geometry: place.geometry, boundingBox: place.boundingBox, label: place.name, i18n },
          h,
        ),
      ]),
    h.div.pipe(css(tightStackStyle)).children([
      AppText.view(
        {
          element: "p",
          appearance: "regular",
          weight: "semibold",
          lineHeight: "tight",
          children: [gazetteerPlaceLabel(place)],
        },
        h,
      ),
      muted(i18n._(msg`We only keep this whole place, never your coordinates.`), h),
      ...EffectArray.fromOption(
        Option.map(form.maybeElevation, (elevation) =>
          h.div.pipe(css(rowStyle)).children([
            muted(
              i18n._(
                msg`${formatElevation(elevation, language)} of altitude, from the device. Only you see it.`,
              ),
              h,
            ),
            AppButton.view(
              {
                mode: "bleed",
                size: "sm",
                onClick: Message.ClickedRemoveElevation(),
                children: [i18n._(msg`Don't keep it`)],
              },
              h,
            ),
          ]),
        ),
      ),
    ]),
  ])

const placeFields = (
  { model, form, language, i18n }: FormInputs & Readonly<{ model: Model }>,
  h: ProfileLocationsEditorViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => {
  const deviceMessage = deviceLookupMessages[form.deviceLookup]

  return [
    h.div.pipe(css(stackStyle)).children([
      AppText.view(
        {
          element: "label",
          appearance: "footnote",
          weight: "medium",
          attributes: { for: String(placeFieldId("Place")) },
          children: [i18n._(msg`Municipality, state or country`)],
        },
        h,
      ),
      Combobox(h, {
        key: "gazetteer-place",
        props: {
          id: placeFieldId("Place"),
          open: model.isPlaceListOpen,
          inputValue: model.placeInput,
          items: model.searchResults.map((place) => ({
            value: place.id,
            label: gazetteerPlaceLabel(place),
          })),
          value: Option.getOrNull(Option.map(form.maybePlace, (place) => place.id)),
          filter: "none",
          sideOffset: 4,
          collisionPadding: 8,
        },
        onEmit: {
          RequestedOpen: () => Message.ChangedPlaceList({ open: true }),
          RequestedClose: () => Message.ChangedPlaceList({ open: false }),
          Picked: ({ value }) =>
            Message.PickedPlace({ id: Predicate.isString(value) ? value : null }),
          RequestedInputValue: ({ inputValue }) => Message.UpdatedPlaceInput({ value: inputValue }),
          Highlighted: () => undefined,
          Settled: () => undefined,
        },
        view: (combobox) =>
          h.div.pipe(css(comboboxWrapperStyle)).children(
            combobox
              .input(h.input)
              .attr("placeholder", i18n._(msg`Search by name: Villa de Leyva, Viçosa, Boyacá…`))
              .pipe(css(textControlStyle)),
            combobox.backdrop(h.div)?.pipe(css(comboboxBackdropStyle)),
            combobox.positioner(h.div).children(
              combobox
                .popup(h.div)
                .pipe(css(comboboxItemsStyle))
                .children(
                  combobox.list(h.div).children(
                    combobox.items.map((item) =>
                      combobox
                        .item({ element: h.div, value: item.value })
                        .class(comboboxItemClassName)
                        .children(
                          Option.match(
                            EffectArray.findFirst(
                              model.searchResults,
                              (place) => place.id === item.value,
                            ),
                            {
                              onNone: () => item.label,
                              onSome: (place) => placeItem({ place, i18n }, h),
                            },
                          ),
                        ),
                    ),
                  ),
                ),
            ),
          ),
      }),
      h.div.pipe(css(rowStyle)).children([
        AppButton.view(
          {
            mode: "outline",
            size: "sm",
            isDisabled: form.deviceLookup === "Locating",
            onClick: Message.ClickedUseDeviceLocation(),
            children: [
              Icons.gps({ size: "sm" }),
              form.deviceLookup === "Locating"
                ? i18n._(msg`Locating…`)
                : i18n._(msg`Use my location`),
            ],
          },
          h,
        ),
        AppButton.view(
          {
            mode: "bleed",
            size: "sm",
            onClick: Message.ChoseMode({ mode: "FreeText" }),
            children: [Icons.signpost({ size: "sm" }), i18n._(msg`Describe it in my own words`)],
          },
          h,
        ),
      ]),
      ...(deviceMessage === null ? [] : [status(i18n._(deviceMessage), h)]),
    ]),
    ...Option.match(form.maybePlace, {
      onNone: () => [],
      onSome: (place) => [
        placePreview({ place, form, language, i18n }, h),
        textInput(
          {
            id: "profile-locations-editor-label",
            label: i18n._(msg`What do you call this place? (optional)`),
            value: form.label,
            placeholder: i18n._(msg`E.g.: farm on the road to Sáchica`),
            description: i18n._(msg`Shows next to the place's name, for those who can see it.`),
            maxLength: 120,
            onInput: (value) => Message.UpdatedLabel({ value }),
          },
          h,
        ),
      ],
    }),
  ]
}

const freeTextFields = (
  { form, i18n }: FormInputs,
  h: ProfileLocationsEditorViewBuilder,
): ReadonlyArray<View.Content<typeof Message.Type>> => [
  h.div.pipe(css(stackStyle)).children([
    textInput(
      {
        id: FREE_TEXT_INPUT_ID,
        label: i18n._(msg`Where you are, in your own words`),
        value: form.freeText,
        placeholder: i18n._(msg`E.g.: Online, Traveling around, Somewhere in Argentina`),
        maxLength: 120,
        onInput: (value) => Message.UpdatedFreeText({ value }),
      },
      h,
    ),
    h.div.pipe(css(rowStyle)).children([
      AppButton.view(
        {
          mode: "bleed",
          size: "sm",
          onClick: Message.ChoseMode({ mode: "Place" }),
          children: [
            Icons.mapPoint({ size: "sm" }),
            i18n._(msg`Choose a municipality, state or country`),
          ],
        },
        h,
      ),
    ]),
  ]),
]

const formActionsStyle = Style.make({
  display: "flex",
  flexWrap: "wrap-reverse",
  justifyContent: "flex-end",
  gap: space[2],
})

const formView = (
  { model, form, language }: Readonly<{ model: Model; form: Form; language: SupportedLanguage }>,
  h: ProfileLocationsEditorViewBuilder,
): View.Content<typeof Message.Type> => {
  const i18n = translatorFor(language)
  const inputs = { form, language, i18n }
  const isEditing = Option.isSome(form.maybeEditingId)
  const title = isEditing ? i18n._(msg`Edit place`) : i18n._(msg`New place in the itinerary`)

  return h.form
    .attr("aria-label", String(title))
    .on("submit", () => Message.SubmittedForm(), { preventDefault: true })
    .attr("novalidate", "")
    .pipe(css(surfaceStyle, formStyle))
    .children([
      h.div.pipe(css(formHeaderStyle)).children([
        AppText.view(
          {
            element: "h3",
            appearance: "large",
            weight: "semibold",
            tone: "secondary",
            children: [title],
          },
          h,
        ),
        AppButton.view(
          {
            mode: "bleed",
            size: "sm",
            ariaLabel: i18n._(msg`Close without saving`),
            title: i18n._(msg`Close`),
            onClick: Message.ClickedCancelForm(),
            children: [Icons.x({ size: "sm" })],
          },
          h,
        ),
      ]),
      h.fieldset
        .pipe(css(fieldsetStyle))
        .children([
          legend(i18n._(msg`Where`), h),
          ...(form.mode === "Place"
            ? placeFields({ ...inputs, model }, h)
            : freeTextFields(inputs, h)),
        ]),
      datesFieldset(inputs, h),
      visibilityFieldset(inputs, h),
      ...Option.toArray(
        Option.map(form.maybeError, (error) => alert(i18n._(formErrorMessages[error]), h)),
      ),
      h.div.pipe(css(formActionsStyle)).children([
        AppButton.view(
          {
            mode: "outline",
            onClick: Message.ClickedCancelForm(),
            children: [i18n._(msg`Cancel`)],
          },
          h,
        ),
        AppButton.view(
          {
            type: "submit",
            tone: "primary",
            isDisabled: form.isSaving,
            children: [
              form.isSaving
                ? i18n._(msg`Saving…`)
                : isEditing
                  ? i18n._(msg`Save changes`)
                  : i18n._(msg`Add place`),
            ],
          },
          h,
        ),
      ]),
    ])
}

export type ViewInputs = LanguageInputs

const intro = ({ i18n }: Readonly<{ i18n: Translator }>, h: ProfileLocationsEditorViewBuilder) =>
  AppText.view(
    {
      element: "p",
      appearance: "footnote",
      isMuted: true,
      children: [
        i18n._(
          msg`Where you grow, where you've lived, where you're passing through. Each place only shows to whoever you choose, and we only keep the municipality, never your coordinates.`,
        ),
      ],
    },
    h,
  )

export const view = ProfileLocationsEditorComposition.view((h, model) => {
  const { language } = h.props

  const isAdding = Option.exists(model.maybeForm, (form) => Option.isNone(form.maybeEditingId))
  const i18n = translatorFor(language)

  return SectionCard.view(
    {
      title: i18n._(msg`My geographic itinerary`),
      icon: Icons.route,
      headingElement: "h2",
      tone: "neutral",
      actions: [
        AppButton.view(
          {
            tone: "primary",
            size: "sm",
            isDisabled: isAdding,
            onClick: Message.ClickedAddLocation(),
            children: [Icons.addCircle({ size: "sm" }), i18n._(msg`Add place`)],
          },
          h,
        ),
      ],
      children: [
        intro({ i18n }, h),
        ...EffectArray.fromOption(
          Option.map(
            Option.filter(model.maybeForm, (form) => Option.isNone(form.maybeEditingId)),
            (form) => formView({ model, form, language }, h),
          ),
        ),
        h.div.pipe(css(stackStyle)).children(timeline({ model, language }, h)),
      ],
    },
    h,
  )
})
