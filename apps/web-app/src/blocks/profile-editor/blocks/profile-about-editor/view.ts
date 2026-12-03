import type { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Handle } from "@gororobas/domain/common/primitives"
import type { PersonProfileRow as PersonProfileRowSchema } from "@gororobas/domain/profiles/domain"
import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { View } from "effect/ui"

import { profileUrl } from "../../../../app/route"
import { matchLoaded } from "../../../../lib/load-result"
import { type Translator, translatorFor } from "../../../../lib/translations"
import { imageUrl } from "../../../../media-urls"
import { AppButton } from "../../../../ui/app-button"
import { AppField } from "../../../../ui/app-field"
import { AppInput, AppTextarea } from "../../../../ui/app-input"
import { AppText } from "../../../../ui/app-text"
import * as Icons from "../../../../ui/icons"
import { profileAvatar } from "../../../../ui/profile-avatar/view"
import { SectionCard } from "../../../../ui/section-card"
import { breakpoint, space, tones } from "../../../../ui/theme"
import { ProfileAboutEditorComposition, type ProfileAboutEditorViewBuilder } from "./composition"
import { isFormChanged } from "./form"
import { Message } from "./message"
import { type Form, HandleCheck, type Model, type SaveError, SaveStatus } from "./model"

type PersonProfileRow = typeof PersonProfileRowSchema.Type

/** Where profiles are shared from, shown so people see the address their handle makes. */
const PUBLIC_HOST = "gororobas.com"

const NAME_FIELD_ID = "profile-about-name"
const HANDLE_FIELD_ID = "profile-about-handle"
const BIO_FIELD_ID = "profile-about-bio"

const formStyle = Style.make({ display: "grid", rowGap: space[5] })
const handleGroupStyle = Style.make({ display: "grid", rowGap: space[2] })
const welcomeStyle = Style.make({ color: tones.primary.shade[800] })

const photoRowStyle = Style.make({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space[4],
})

const photoActionsStyle = Style.make({ display: "grid", rowGap: space[2], justifyItems: "start" })
const buttonRowStyle = Style.make({ display: "flex", flexWrap: "wrap", gap: space[2] })

const footerStyle = Style.make({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[3],
}).pipe(Style.when(breakpoint.sm, { flexWrap: "nowrap" }))

const handleStatusStyle = Style.make({ display: "flex", alignItems: "center", gap: space[1] })

const saveErrors: Readonly<Record<SaveError, MessageDescriptor>> = {
  NameMissing: msg`Your name can't be empty.`,
  HandleInvalid: msg`Fix your handle before saving.`,
  HandleTaken: msg`Someone already uses this handle. Try another one.`,
  PhotoInvalid: msg`This photo can't be used. Upload another image.`,
  SaveFailed: msg`Couldn't save your changes. Try again in a moment.`,
}

const caption = (
  {
    text,
    tone,
    isLive = false,
  }: Readonly<{ text: string; tone?: "destructive" | "primary"; isLive?: boolean }>,
  h: ProfileAboutEditorViewBuilder,
) =>
  AppText.view(
    {
      element: "p",
      appearance: "footnote",
      ...(tone === undefined ? { isMuted: true } : { tone }),
      attributes: isLive ? { role: "status", "aria-live": "polite" } : {},
      children: [text],
    },
    h,
  )

const photoField = (
  { form, model, i18n }: Readonly<{ form: Form; model: Model; i18n: Translator }>,
  h: ProfileAboutEditorViewBuilder,
) => {
  const isUploading = model.photoUpload === "Uploading"
  const hasPhoto = Option.isSome(form.maybePhotoId)

  return h.div.pipe(css(photoRowStyle)).children([
    profileAvatar(
      {
        name: form.name.trim() === "" ? "?" : form.name,
        maybePhotoUrl: Option.map(form.maybePhotoId, (id) => imageUrl(id, 300)),
        size: "large",
      },
      h,
    ),
    h.div.pipe(css(photoActionsStyle)).children([
      h.div.pipe(css(buttonRowStyle)).children([
        AppButton.view(
          {
            mode: "outline",
            size: "sm",
            isDisabled: isUploading,
            onClick: Message.ClickedChoosePhoto(),
            children: [
              Icons.camera({ size: "sm" }),
              isUploading
                ? i18n._(msg`Uploading…`)
                : hasPhoto
                  ? i18n._(msg`Change photo`)
                  : i18n._(msg`Upload a photo`),
            ],
          },
          h,
        ),
        ...(hasPhoto
          ? [
              AppButton.view(
                {
                  mode: "faded",
                  size: "sm",
                  isDisabled: isUploading,
                  onClick: Message.ClickedRemovePhoto(),
                  children: [i18n._(msg`Remove`)],
                },
                h,
              ),
            ]
          : []),
      ]),
      model.photoUpload === "Failed"
        ? caption(
            {
              text: i18n._(msg`Couldn't upload this image. Try another one.`),
              tone: "destructive",
              isLive: true,
            },
            h,
          )
        : caption({ text: i18n._(msg`A square photo of you or your garden works best.`) }, h),
    ]),
  ])
}

const handleStatus = (
  { check, i18n, url }: Readonly<{ check: HandleCheck; i18n: Translator; url: string }>,
  h: ProfileAboutEditorViewBuilder,
): View.Content<typeof Message.Type> =>
  HandleCheck.match(check, {
    Unchanged: () => caption({ text: i18n._(msg`Your profile lives at ${url}`) }, h),
    Checking: () => caption({ text: i18n._(msg`Checking if it's free…`), isLive: true }, h),
    Available: () =>
      h.div
        .attr("role", "status")
        .pipe(css(handleStatusStyle))
        .children([
          Icons.check({ size: "sm", tone: "primary" }),
          caption({ text: i18n._(msg`Available. Your profile would move to ${url}`) }, h),
        ]),
    Taken: () =>
      caption(
        {
          text: i18n._(msg`Someone already uses this handle. Try another one.`),
          tone: "destructive",
          isLive: true,
        },
        h,
      ),
    Invalid: () =>
      caption(
        {
          text: i18n._(msg`Use 3 to 90 lowercase letters, numbers and hyphens.`),
          tone: "destructive",
          isLive: true,
        },
        h,
      ),
    Unknown: () =>
      caption(
        { text: i18n._(msg`Couldn't check it right now. Saving will tell.`), isLive: true },
        h,
      ),
  })

const saveStatus = (
  { save, isChanged, i18n }: Readonly<{ save: SaveStatus; isChanged: boolean; i18n: Translator }>,
  h: ProfileAboutEditorViewBuilder,
): View.Content<typeof Message.Type> =>
  SaveStatus.match(save, {
    Idle: () =>
      caption({ text: isChanged ? i18n._(msg`You have unsaved changes.`) : "", isLive: true }, h),
    Saving: () => caption({ text: i18n._(msg`Saving…`), isLive: true }, h),
    Saved: () => caption({ text: i18n._(msg`Saved.`), tone: "primary", isLive: true }, h),
    Failed: ({ error }) =>
      caption({ text: i18n._(saveErrors[error]), tone: "destructive", isLive: true }, h),
  })

/** After onboarding, an empty profile invites what makes it recognizable. */
const welcome = (i18n: Translator, h: ProfileAboutEditorViewBuilder) =>
  h.div.pipe(css(welcomeStyle)).children([
    AppText.view(
      {
        element: "p",
        appearance: "footnote",
        children: [
          i18n._(
            msg`Add a photo and a few words about yourself, so people know who they're talking to.`,
          ),
        ],
      },
      h,
    ),
  ])

const editor = (
  {
    model,
    profile,
    language,
  }: Readonly<{ model: Model; profile: PersonProfileRow; language: SupportedLanguage }>,
  h: ProfileAboutEditorViewBuilder,
) => {
  const i18n = translatorFor(language)
  const { form } = model
  const isChanged = isFormChanged(profile, form)
  const isSaving = SaveStatus.guards.Saving(model.save)
  const publicUrl = `${PUBLIC_HOST}${profileUrl(language, {
    handle: Option.getOrElse(Schema.decodeOption(Handle)(form.handle), () => profile.handle),
  })}`

  return h.form
    .on("submit", () => Message.SubmittedForm(), { preventDefault: true })
    .pipe(css(formStyle))
    .children([
      ...(profile.bio === null && profile.photoId === null ? [welcome(i18n, h)] : []),
      photoField({ form, model, i18n }, h),
      AppField.view(
        {
          label: i18n._(msg`Name`),
          labelAttributes: { for: String(NAME_FIELD_ID) },
          description: i18n._(msg`How people see you across Gororobas.`),
          control: AppInput.view<typeof Message.Type>(
            {
              input: h.input
                .id(NAME_FIELD_ID)
                .value(form.name)
                .attr("required", "")
                .attr("maxlength", "128")
                .attr("autocomplete", "name")
                .on("input", ({ value }) => ((value) => Message.UpdatedName({ value }))(value)),
            },
            h,
          ),
        },
        h,
      ),
      h.div.pipe(css(handleGroupStyle)).children([
        AppField.view(
          {
            label: i18n._(msg`Handle`),
            labelAttributes: { for: String(HANDLE_FIELD_ID) },
            control: AppInput.view<typeof Message.Type>(
              {
                prefix: "@",
                input: h.input
                  .id(HANDLE_FIELD_ID)
                  .value(form.handle)
                  .attr("required", "")
                  .attr("maxlength", "90")
                  .attr("autocapitalize", "none")
                  .attr("autocomplete", "username")
                  .attr("spellcheck", "false")
                  .attr(
                    "aria-invalid",
                    HandleCheck.guards.Taken(model.handleCheck) ||
                      HandleCheck.guards.Invalid(model.handleCheck)
                      ? "true"
                      : "false",
                  )
                  .on("input", ({ value }) => ((value) => Message.UpdatedHandle({ value }))(value)),
              },
              h,
            ),
          },
          h,
        ),
        handleStatus({ check: model.handleCheck, i18n, url: publicUrl }, h),
      ]),
      AppField.view(
        {
          label: i18n._(msg`About you`),
          labelAttributes: { for: String(BIO_FIELD_ID) },
          description: i18n._(
            msg`What you grow, what you're learning, what you can share. Leave a blank line between paragraphs.`,
          ),
          control: AppTextarea.view<typeof Message.Type>(
            {
              textarea: h.textarea
                .id(BIO_FIELD_ID)
                .value(form.bio)
                .attr("rows", String(6))
                .attr("maxlength", "4000")
                .on("input", ({ value }) => ((value) => Message.UpdatedBio({ value }))(value)),
            },
            h,
          ),
        },
        h,
      ),
      h.div.pipe(css(footerStyle)).children([
        saveStatus({ save: model.save, isChanged, i18n }, h),
        h.div.pipe(css(buttonRowStyle)).children([
          ...(isChanged
            ? [
                AppButton.view(
                  {
                    mode: "outline",
                    isDisabled: isSaving,
                    onClick: Message.ClickedDiscardChanges(),
                    children: [i18n._(msg`Discard`)],
                  },
                  h,
                ),
              ]
            : []),
          AppButton.view(
            {
              type: "submit",
              tone: "primary",
              isDisabled:
                !isChanged ||
                isSaving ||
                model.photoUpload === "Uploading" ||
                HandleCheck.guards.Taken(model.handleCheck),
              children: [isSaving ? i18n._(msg`Saving…`) : i18n._(msg`Save changes`)],
            },
            h,
          ),
        ]),
      ]),
    ])
}

export const view = ProfileAboutEditorComposition.view((h, model) => {
  const { language } = h.props

  const i18n = translatorFor(language)
  const maybeProfile = AsyncResult.value(model.profile)

  return SectionCard.view(
    {
      title: i18n._(msg`About me`),
      icon: Icons.user,
      headingElement: "h2",
      tone: "neutral",
      ...Option.match(maybeProfile, {
        onNone: () => ({}),
        onSome: (profile) => ({
          footerLink: {
            label: i18n._(msg`See your public profile`),
            href: profileUrl(language, { handle: profile.handle }),
          },
        }),
      }),
      children: matchLoaded(model.profile, {
        onEmpty: () => [caption({ text: i18n._(msg`Loading your profile…`), isLive: true }, h)],
        onFailure: () => [
          caption(
            {
              text: i18n._(msg`Couldn't load your profile. Try again in a moment.`),
              tone: "destructive",
              isLive: true,
            },
            h,
          ),
        ],
        onData: (profile) => [editor({ model, profile, language }, h)],
      }),
    },
    h,
  )
})
