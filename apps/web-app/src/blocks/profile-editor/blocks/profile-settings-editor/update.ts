import { Array as EffectArray, Match, Option, Predicate } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiStruct } from "effect/ui"

import { RequestAccountDeletion, SaveLanguage, SaveProfileSetting } from "./command"
import { ProfileSettingsEditorComposition } from "./composition"
import { OutMessage } from "./message"
import { AccountDeletion, type Model, SettingSave } from "./model"

const isSaving = (model: Model) => SettingSave.guards.Saving(model.save)

const deletionStep = (model: Model, deletion: AccountDeletion) =>
  UiStruct.evolve(model, { deletion: () => deletion })

export const update = ProfileSettingsEditorComposition.update({
  SucceededLoadProfile: ($, message) => {
    const model = $.model
    const { profile } = message
    return $.set(UiStruct.evolve(model, { profile: () => AsyncResult.success(profile) }))
  },
  FailedLoadProfile: ($, message) => {
    const model = $.model
    const { error } = message
    return $.set(UiStruct.evolve(model, { profile: () => AsyncResult.fail(error) }))
  },
  SucceededLoadAccount: ($, message) => {
    const model = $.model
    const { account } = message
    return $.set(UiStruct.evolve(model, { account: () => AsyncResult.success(account) }))
  },
  FailedLoadAccount: ($, message) => {
    const model = $.model
    const { error } = message
    return $.set(UiStruct.evolve(model, { account: () => AsyncResult.fail(error) }))
  },

  ChoseProfileVisibility: ($, message) => {
    const model = $.model
    const { visibility } = message

    const next = Option.match(AsyncResult.value(model.profile), {
      onNone: () => ({ model }),
      onSome: (profile) =>
        isSaving(model) || profile.visibility === visibility
          ? { model }
          : {
              model: UiStruct.evolve(model, {
                profile: () => AsyncResult.success({ ...profile, visibility }),
                save: () => SettingSave.Saving({ setting: "ProfileVisibility" }),
              }),
              commands: [
                SaveProfileSetting.make({ setting: "ProfileVisibility", update: { visibility } }),
              ],
            },
    })

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ChoseBookmarksVisibility: ($, message) => {
    const model = $.model
    const { visibility } = message

    const next = Option.match(AsyncResult.value(model.profile), {
      onNone: () => ({ model }),
      onSome: (profile) =>
        isSaving(model) || profile.bookmarksVisibility === visibility
          ? { model }
          : {
              model: UiStruct.evolve(model, {
                profile: () => AsyncResult.success({ ...profile, bookmarksVisibility: visibility }),
                save: () => SettingSave.Saving({ setting: "BookmarksVisibility" }),
              }),
              commands: [
                SaveProfileSetting.make({
                  setting: "BookmarksVisibility",
                  update: { bookmarksVisibility: visibility },
                }),
              ],
            },
    })

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ChoseLanguage: ($, message) => {
    const model = $.model
    const { language } = message

    const next = Option.match(AsyncResult.value(model.account), {
      onNone: () => ({ model }),
      onSome: (account) =>
        isSaving(model) || account.preferredLanguage === language
          ? { model }
          : {
              model: UiStruct.evolve(model, {
                account: () => AsyncResult.success({ ...account, preferredLanguage: language }),
                save: () => SettingSave.Saving({ setting: "Language" }),
              }),
              commands: [SaveLanguage.make({ language })],
            },
    })

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  SucceededSaveSetting: ($, message) => {
    const model = $.model
    const { setting } = message
    return $.set(UiStruct.evolve(model, { save: () => SettingSave.Saved({ setting }) }))
  },
  SucceededSaveLanguage: ($, message) => {
    const model = $.model
    const { language } = message
    return $.set(
      UiStruct.evolve(model, { save: () => SettingSave.Saved({ setting: "Language" }) }),
    ).emit(OutMessage.ChoseLanguage({ language }))
  },
  FailedSaveSetting: ($, message) => {
    const model = $.model
    const { setting } = message

    return $.set(
      UiStruct.evolve(model, {
        save: () => SettingSave.Failed({ setting }),
        reloadCount: (count) => count + 1,
      }),
    )
  },

  ClickedSignOut: ($) => {
    const model = $.model
    return $.set(model).emit(OutMessage.RequestedSignOut())
  },

  ClickedDeleteAccount: ($) => {
    const model = $.model

    const next =
      AccountDeletion.guards.Idle(model.deletion) || AccountDeletion.guards.Blocked(model.deletion)
        ? {
            model: deletionStep(model, AccountDeletion.Asking({ organizationIds: [] })),
            commands: [RequestAccountDeletion.make({ maybeConfirmation: Option.none() })],
          }
        : { model }

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ConfirmedDeleteOrganizations: ($) => {
    const model = $.model

    const next = (() => {
      if (!AccountDeletion.guards.ConfirmingOrganizations(model.deletion)) return { model }
      const organizationIds = model.deletion.organizations.map(
        ({ organizationId }) => organizationId,
      )

      return {
        model: deletionStep(model, AccountDeletion.Asking({ organizationIds })),
        commands: [
          RequestAccountDeletion.make({ maybeConfirmation: Option.some({ organizationIds }) }),
        ],
      }
    })()

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ConfirmedDeleteAccount: ($) => {
    const model = $.model

    const next = (() => {
      if (!AccountDeletion.guards.ConfirmingContent(model.deletion)) return { model }
      const { scope } = model.deletion

      return {
        model: deletionStep(model, AccountDeletion.Deleting({ scope })),
        commands: [
          RequestAccountDeletion.make({
            maybeConfirmation: Option.some({
              organizationIds: scope.organizations.map(({ organizationId }) => organizationId),
              scope,
            }),
          }),
        ],
      }
    })()

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ClickedCancelDeletion: ($) => {
    const model = $.model
    return $.set(deletionStep(model, AccountDeletion.Idle()))
  },
  SucceededRequestAccountDeletion: ($, message) => {
    const model = $.model
    const { result } = message

    const next = (() => {
      // Asked again after confirming: what they reviewed changed in the meantime.
      const hasChanged =
        AccountDeletion.guards.Deleting(model.deletion) ||
        (AccountDeletion.guards.Asking(model.deletion) &&
          EffectArray.isReadonlyArrayNonEmpty(model.deletion.organizationIds) &&
          Predicate.isTagged(result, "ConfirmOrgDeletion"))

      return Match.value(result).pipe(
        Match.tagsExhaustive({
          ConfirmOrgDeletion: ({ organizations }) => ({
            model: deletionStep(
              model,
              AccountDeletion.ConfirmingOrganizations({ organizations, hasChanged }),
            ),
          }),
          ConfirmContentDeletion: ({ personalContent, organizations }) => ({
            model: deletionStep(
              model,
              AccountDeletion.ConfirmingContent({
                scope: { personalContent, organizations },
                hasChanged,
              }),
            ),
          }),
          Success: () => ({ model, outMessage: OutMessage.DeletedAccount() }),
        }),
      )
    })()

    return $.set(next.model).emit(
      ...("outMessage" in next && next.outMessage !== undefined ? [next.outMessage] : []),
    )
  },
  FailedRequestAccountDeletion: ($, message) => {
    const model = $.model
    const { blocker } = message
    return $.set(deletionStep(model, AccountDeletion.Blocked({ blocker })))
  },
})
