import { ProfileRowUpdate } from "@gororobas/domain/profiles/domain"
import { Effect, Layer, Option, Predicate, Schema } from "effect"
import { Command } from "effect/ui"
import { HtmlFiles } from "effect/ui/html"

import { GororobasApiClient } from "../../../../api-client"
import { SessionAccess } from "../../../../session-access"
import { Message } from "./message"

type ChoosePhotoResult =
  | typeof Message.cases.CancelledChoosePhoto.Type
  | typeof Message.cases.SucceededUploadPhoto.Type
  | typeof Message.cases.FailedUploadPhoto.Type

/** Picks an image and uploads it; the photo only becomes theirs once the form is saved. */
export class ChoosePhoto extends Command.Service<ChoosePhoto>()(
  "profile-about-editor/ChoosePhoto",
  {
    success: Schema.Union([
      Message.cases.CancelledChoosePhoto,
      Message.cases.SucceededUploadPhoto,
      Message.cases.FailedUploadPhoto,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      const uploadPhoto = (file: globalThis.File) => {
        const form = new FormData()
        form.append("file", file, file.name)

        return api.mediaAssets.uploadMedia({ payload: form }).pipe(
          Effect.match({
            onFailure: () => Message.FailedUploadPhoto(),
            onSuccess: ({ id }) => Message.SucceededUploadPhoto({ id }),
          }),
        )
      }

      return () =>
        HtmlFiles.Files.use((files) => files.pick({ accept: ["image/*"] })).pipe(
          Effect.map(({ files }) => Option.fromNullishOr(files[0])),
          Effect.flatMap((maybeFile): Effect.Effect<ChoosePhotoResult> =>
            Option.isSome(maybeFile)
              ? uploadPhoto(maybeFile.value)
              : Effect.succeed(Message.CancelledChoosePhoto()),
          ),
        )
    }),
  )
}

export class SaveProfile extends Command.Service<SaveProfile>()(
  "profile-about-editor/SaveProfile",
  {
    args: { update: ProfileRowUpdate },
    success: Schema.Union([Message.cases.SucceededSaveProfile, Message.cases.FailedSaveProfile]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient
      const access = yield* SessionAccess

      return ({ update }) =>
        api.people.updateProfile({ payload: update }).pipe(
          // The app bar shows their name from the session kept on this device.
          Effect.tap(() => (update.name === undefined ? Effect.void : access.setName(update.name))),
          Effect.match({
            onFailure: (error: { readonly _tag: string }) =>
              Message.FailedSaveProfile({
                error: Predicate.isTagged(error, "HandleTakenError")
                  ? "HandleTaken"
                  : Predicate.isTagged(error, "InvalidMediaAssetError")
                    ? "PhotoInvalid"
                    : "SaveFailed",
              }),
            onSuccess: () => Message.SucceededSaveProfile(),
          }),
        )
    }),
  )
}

export const CommandsLayer = Layer.mergeAll(ChoosePhoto.layer, SaveProfile.layer)
