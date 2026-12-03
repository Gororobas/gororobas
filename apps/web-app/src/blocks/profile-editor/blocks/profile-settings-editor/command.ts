import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { AccountDeletionConfirmation } from "@gororobas/domain/people/domain"
import { ProfileRowUpdate } from "@gororobas/domain/profiles/domain"
import { Effect, Layer, Option, Predicate, Schema } from "effect"
import { Command } from "effect/ui"

import { GororobasApiClient } from "../../../../api-client"
import { Message } from "./message"
import { Setting } from "./model"

export class SaveProfileSetting extends Command.Service<SaveProfileSetting>()(
  "profile-settings-editor/SaveProfileSetting",
  {
    args: { setting: Setting, update: ProfileRowUpdate },
    success: Schema.Union([Message.cases.SucceededSaveSetting, Message.cases.FailedSaveSetting]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ setting, update }) =>
        api.people.updateProfile({ payload: update }).pipe(
          Effect.match({
            onFailure: () => Message.FailedSaveSetting({ setting }),
            onSuccess: () => Message.SucceededSaveSetting({ setting }),
          }),
        )
    }),
  )
}

export class SaveLanguage extends Command.Service<SaveLanguage>()(
  "profile-settings-editor/SaveLanguage",
  {
    args: { language: SupportedLanguage },
    success: Schema.Union([Message.cases.SucceededSaveLanguage, Message.cases.FailedSaveSetting]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ language }) =>
        api.people.updateMyAccount({ payload: { preferredLanguage: language } }).pipe(
          Effect.match({
            onFailure: () => Message.FailedSaveSetting({ setting: "Language" }),
            onSuccess: () => Message.SucceededSaveLanguage({ language }),
          }),
        )
    }),
  )
}

/** Without a confirmation, only asks what deleting would take with it. */
export class RequestAccountDeletion extends Command.Service<RequestAccountDeletion>()(
  "profile-settings-editor/RequestAccountDeletion",
  {
    args: { maybeConfirmation: Schema.Option(AccountDeletionConfirmation) },
    success: Schema.Union([
      Message.cases.SucceededRequestAccountDeletion,
      Message.cases.FailedRequestAccountDeletion,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ maybeConfirmation }) =>
        api.people
          .deletePerson({
            payload: Option.match(maybeConfirmation, {
              onNone: () => ({}),
              onSome: (confirm) => ({ confirm }),
            }),
          })
          .pipe(
            Effect.match({
              onFailure: (error) =>
                Message.FailedRequestAccountDeletion({
                  blocker:
                    Predicate.isTagged(error, "AccountDeletionError") &&
                    Predicate.isTagged(error.reason, "SoleOrgManager")
                      ? "SoleOrganizationManager"
                      : Predicate.isTagged(error, "AccountDeletionError")
                        ? "LastAdministrator"
                        : "RequestFailed",
                }),
              onSuccess: (result) => Message.SucceededRequestAccountDeletion({ result }),
            }),
          )
    }),
  )
}

export const CommandsLayer = Layer.mergeAll(
  SaveProfileSetting.layer,
  SaveLanguage.layer,
  RequestAccountDeletion.layer,
)
