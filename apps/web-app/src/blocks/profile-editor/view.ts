import type { SupportedLanguage } from "@gororobas/domain/common/enums"
import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { View } from "effect/ui"

import { loginUrl, profileEditorUrl, ProfileEditorSection } from "../../app/route"
import type { LanguageInputs } from "../../lib/language"
import { type Translator, translatorFor } from "../../lib/translations"
import { AppButton } from "../../ui/app-button"
import { AppText } from "../../ui/app-text"
import * as Icons from "../../ui/icons"
import type { IconConfig } from "../../ui/icons"
import { SectionCard } from "../../ui/section-card"
import { TabNavigation } from "../../ui/tab-navigation"
import { measure, space } from "../../ui/theme"
import { ProfileAboutEditor } from "./blocks/profile-about-editor/block"
import { ProfileLocationsEditor } from "./blocks/profile-locations-editor/block"
import { ProfileSettingsEditor } from "./blocks/profile-settings-editor/block"
import { ProfileEditorComposition, type ProfileEditorViewBuilder } from "./composition"
import { Message } from "./message"
import type { Model } from "./model"

/** Whether the app knows yet who's reading, which decides between the editor and signing in. */
export type SessionPhase = "Restoring" | "SignedOut" | "SignedIn"

export type ViewInputs = LanguageInputs &
  Readonly<{ section: ProfileEditorSection; sessionPhase: SessionPhase }>

const pageStyle = Style.make({
  display: "grid",
  rowGap: space[5],
  marginInline: "auto",
  inlineSize: "100%",
  maxInlineSize: measure.prose,
  paddingBlock: space[6],
  paddingInline: space[4],
})

const headerStyle = Style.make({ display: "grid", rowGap: space[3] })
const promptStyle = Style.make({ display: "grid", rowGap: space[3], justifyItems: "start" })

const sectionLabels: Readonly<Record<ProfileEditorSection, MessageDescriptor>> = {
  About: msg`About me`,
  Places: msg`Places`,
  Settings: msg`Settings`,
}

const sectionIcons: Readonly<
  Record<ProfileEditorSection, (config?: IconConfig) => View.Content<typeof Message.Type>>
> = {
  About: Icons.user,
  Places: Icons.route,
  Settings: Icons.lock,
}

const sections = (
  {
    language,
    section,
    i18n,
  }: Readonly<{ language: SupportedLanguage; section: ProfileEditorSection; i18n: Translator }>,
  h: ProfileEditorViewBuilder,
) =>
  TabNavigation.view(
    {
      ariaLabel: i18n._(msg`Sections of your account`),
      items: ProfileEditorSection.literals.map((item) => ({
        key: item,
        label: i18n._(sectionLabels[item]),
        maybeIcon: sectionIcons[item],
        href: profileEditorUrl(language, item),
        isCurrent: item === section,
      })),
    },
    h,
  )

const signInPrompt = (
  { language, i18n }: Readonly<{ language: SupportedLanguage; i18n: Translator }>,
  h: ProfileEditorViewBuilder,
) =>
  SectionCard.view(
    {
      title: i18n._(msg`Your account`),
      icon: Icons.user,
      headingElement: "h1",
      tone: "neutral",
      children: [
        h.div.pipe(css(promptStyle)).children([
          AppText.view(
            {
              element: "p",
              children: [
                i18n._(
                  msg`Sign in to edit your profile, record your places and choose your settings.`,
                ),
              ],
            },
            h,
          ),
          AppButton.view(
            { tone: "primary", href: loginUrl(language), children: [i18n._(msg`Sign in`)] },
            h,
          ),
        ]),
      ],
    },
    h,
  )

const sectionView = (
  {
    model,
    language,
    section,
  }: {
    readonly model: Model
    readonly language: SupportedLanguage
    readonly section: ProfileEditorSection
  },
  h: ProfileEditorViewBuilder,
) =>
  h.div.children(
    h.div.attr("hidden", section === "About" ? undefined : "").children(
      ProfileAboutEditor(h, {
        key: "about",
        props: { language },
      }),
    ),
    h.div.attr("hidden", section === "Places" ? undefined : "").children(
      ProfileLocationsEditor(h, {
        key: "places",
        props: { language, deviceLocation: model.deviceLocation },
        onEmit: { RequestedDeviceLocation: () => Message.RequestedDeviceLocation() },
      }),
    ),
    h.div.attr("hidden", section === "Settings" ? undefined : "").children(
      ProfileSettingsEditor(h, {
        key: "settings",
        props: { language },
        onEmit: {
          RequestedSignOut: () => Message.RequestedSignOut(),
          ChoseLanguage: ({ language }) => Message.ChoseLanguage({ language }),
          DeletedAccount: () => Message.DeletedAccount(),
        },
      }),
    ),
  )

export const view = ProfileEditorComposition.view((h, model) => {
  const { language, section, sessionPhase } = h.props

  const i18n = translatorFor(language)

  if (sessionPhase === "Restoring") {
    return h.div.pipe(css(pageStyle)).children([
      AppText.view(
        {
          element: "p",
          attributes: { role: "status" },
          children: [i18n._(msg`Checking your session…`)],
        },
        h,
      ),
    ])
  } else if (sessionPhase === "SignedOut") {
    return h.div.pipe(css(pageStyle)).children([signInPrompt({ language, i18n }, h)])
  } else {
    return h.div.pipe(css(pageStyle)).children([
      h.header.pipe(css(headerStyle)).children([
        AppText.view(
          {
            element: "h1",
            appearance: "xl",
            weight: "semibold",
            tone: "secondary",
            children: [i18n._(msg`Your account`)],
          },
          h,
        ),
        sections({ language, section, i18n }, h),
      ]),
      sectionView({ model, section, language }, h),
    ])
  }
})
