import { Option, Result } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiStruct } from "effect/ui"

import { ChoosePhoto, SaveProfile } from "./command"
import { ProfileAboutEditorComposition } from "./composition"
import { changesOf, formFromProfile, handleCheckFor, normalizeHandle } from "./form"
import { type Form, HandleCheck, type Model, SaveStatus } from "./model"

/** Any edit makes the last save's outcome stale. */
const editForm = (model: Model, edit: (form: Form) => Form) =>
  UiStruct.evolve(model, {
    form: edit,
    save: (save) => (SaveStatus.guards.Saving(save) ? save : SaveStatus.Idle()),
  })

export const update = ProfileAboutEditorComposition.update({
  SucceededLoadProfile: ($, message) => {
    const model = $.model
    const { profile } = message

    return $.set(
      UiStruct.evolve(model, {
        profile: () => AsyncResult.success(profile),
        form: () => formFromProfile(profile),
        handleCheck: () => HandleCheck.Unchanged(),
      }),
    )
  },
  FailedLoadProfile: ($, message) => {
    const model = $.model
    const { error } = message
    return $.set(UiStruct.evolve(model, { profile: () => AsyncResult.fail(error) }))
  },

  UpdatedName: ($, message) => {
    const model = $.model
    const { value } = message
    return $.set(editForm(model, (form) => ({ ...form, name: value })))
  },
  UpdatedBio: ($, message) => {
    const model = $.model
    const { value } = message
    return $.set(editForm(model, (form) => ({ ...form, bio: value })))
  },
  UpdatedHandle: ($, message) => {
    const model = $.model
    const { value } = message

    const next = (() => {
      const handle = normalizeHandle(value)

      return {
        model: UiStruct.evolve(
          editForm(model, (form) => ({ ...form, handle })),
          {
            handleCheck: (current) =>
              Option.match(AsyncResult.value(model.profile), {
                onNone: () => current,
                onSome: (profile) => handleCheckFor(profile, handle),
              }),
          },
        ),
      }
    })()

    return $.set(next.model)
  },
  // Answers for a handle that's no longer typed are stale.
  SucceededCheckHandle: ($, message) => {
    const model = $.model
    const { handle, isAvailable } = message

    const next =
      handle === model.form.handle && HandleCheck.guards.Checking(model.handleCheck)
        ? {
            model: UiStruct.evolve(model, {
              handleCheck: () => (isAvailable ? HandleCheck.Available() : HandleCheck.Taken()),
            }),
          }
        : { model }

    return $.set(next.model)
  },
  FailedCheckHandle: ($, message) => {
    const model = $.model
    const { handle } = message
    const next =
      handle === model.form.handle && HandleCheck.guards.Checking(model.handleCheck)
        ? { model: UiStruct.evolve(model, { handleCheck: () => HandleCheck.Unknown() }) }
        : { model }
    return $.set(next.model)
  },

  ClickedChoosePhoto: ($) =>
    $.model.photoUpload === "Uploading"
      ? $.model
      : $.evolve({ photoUpload: "Uploading" }).run(ChoosePhoto.make()),
  CancelledChoosePhoto: ($) => {
    const model = $.model
    return $.set(UiStruct.evolve(model, { photoUpload: () => "Idle" }))
  },
  SucceededUploadPhoto: ($, message) => {
    const model = $.model
    const { id } = message

    return $.set(
      UiStruct.evolve(
        editForm(model, (form) => ({ ...form, maybePhotoId: Option.some(id) })),
        { photoUpload: () => "Idle" },
      ),
    )
  },
  FailedUploadPhoto: ($) => {
    const model = $.model
    return $.set(UiStruct.evolve(model, { photoUpload: () => "Failed" }))
  },
  ClickedRemovePhoto: ($) => {
    const model = $.model
    return $.set(editForm(model, (form) => ({ ...form, maybePhotoId: Option.none() })))
  },

  SubmittedForm: ($) => {
    const model = $.model
    if (SaveStatus.guards.Saving(model.save) || HandleCheck.guards.Taken(model.handleCheck)) {
      return model
    }

    return Option.match(AsyncResult.value(model.profile), {
      onNone: () => model,
      onSome: (profile) =>
        Result.match(changesOf(profile, model.form), {
          onFailure: (error) => $.evolve({ save: SaveStatus.Failed({ error }) }),
          onSuccess: (update) =>
            $.evolve({ save: SaveStatus.Saving() }).run(SaveProfile.make({ update })),
        }),
    })
  },
  ClickedDiscardChanges: ($) => {
    const model = $.model

    const next = Option.match(AsyncResult.value(model.profile), {
      onNone: () => ({ model }),
      onSome: (profile) => ({
        model: UiStruct.evolve(model, {
          form: () => formFromProfile(profile),
          handleCheck: () => HandleCheck.Unchanged(),
          photoUpload: () => "Idle",
          save: () => SaveStatus.Idle(),
        }),
      }),
    })

    return $.set(next.model)
  },
  SucceededSaveProfile: ($) => {
    const model = $.model

    return $.set(
      UiStruct.evolve(model, {
        save: () => SaveStatus.Saved(),
        reloadCount: (count) => count + 1,
      }),
    )
  },
  FailedSaveProfile: ($, message) => {
    const model = $.model
    const { error } = message

    return $.set(
      UiStruct.evolve(model, {
        save: () => SaveStatus.Failed({ error }),
        handleCheck: (current) => (error === "HandleTaken" ? HandleCheck.Taken() : current),
      }),
    )
  },
})
