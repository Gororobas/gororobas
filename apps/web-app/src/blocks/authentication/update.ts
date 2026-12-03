import { Array as EffectArray, Predicate } from "effect"

import {
  CODE_FIELD_ID,
  CheckConnection,
  CompleteOnboarding,
  EMAIL_FIELD_ID,
  FocusField,
  NAME_FIELD_ID,
  ReloadPage,
  ResendCode,
  SendCode,
  SignOut,
  VerifyCode,
  WaitForResendCooldown,
} from "./command"
import { AuthenticationComposition } from "./composition"
import { OutMessage, RestoredSession } from "./message"
import {
  CODE_LENGTH,
  type AuthenticationNotice,
  type Model,
  type PendingCode,
  awaitingCode,
  enteringEmail,
  isSignedIn,
  signedIn,
} from "./model"

/** The code field is where the next step happens: it takes focus as soon as the email is sent. */
const sentCode = (pending: PendingCode, notice?: AuthenticationNotice) => ({
  model: {
    stage: awaitingCode({ pending, canResend: false, ...(notice === undefined ? {} : { notice }) }),
  },
  commands: [
    WaitForResendCooldown.make({ sentAt: pending.sentAt }),
    FocusField.make({ id: CODE_FIELD_ID }),
  ],
})

const verifyCode = (model: Model) =>
  Predicate.isTagged(model.stage, "AwaitingCode") &&
  !model.stage.isBusy &&
  model.stage.code.length === CODE_LENGTH
    ? {
        model: { stage: { ...model.stage, isBusy: true, notice: null } },
        commands: [VerifyCode.make({ pending: model.stage.pending, code: model.stage.code })],
      }
    : { model }

const signOut = (model: Model) =>
  Predicate.isTagged(model.stage, "SignedIn") && !model.stage.isSigningOut
    ? { model: { stage: { ...model.stage, isSigningOut: true } }, commands: [SignOut.make()] }
    : { model }

export const update = AuthenticationComposition.update({
  ChangedSessionAccess: ($, message) => {
    const model = $.model
    const { state } = message

    const next = (() => {
      const { stage } = model

      if (
        state.status === "SignedOut" &&
        (isSignedIn(model) || Predicate.isTagged(stage, "Restoring"))
      ) {
        return { model: { stage: enteringEmail() } }
      }

      if (
        state.identity !== null &&
        (Predicate.isTagged(stage, "SignedIn") || Predicate.isTagged(stage, "Restoring"))
      ) {
        return { model: { stage: signedIn(state.identity.name, state.status) } }
      }

      return { model }
    })()

    return $.set(next.model)
  },
  ChangedConnection: ($) => {
    const model = $.model

    return $.set(model).run(CheckConnection.make())
  },
  SwitchedAccount: ($) => {
    const model = $.model

    return $.set(model).run(ReloadPage.make())
  },
  UpdatedEmail: ($, message) => {
    const model = $.model
    const { value } = message

    const next = Predicate.isTagged(model.stage, "EnteringEmail")
      ? { model: { stage: { ...model.stage, email: value } } }
      : { model }
    return $.set(next.model)
  },
  SubmittedEmail: ($) => {
    const model = $.model
    const { language } = $.props

    const next =
      Predicate.isTagged(model.stage, "EnteringEmail") && !model.stage.isSending
        ? {
            model: { stage: { ...model.stage, isSending: true, error: null } },
            commands: [SendCode.make({ email: model.stage.email, language })],
          }
        : { model }

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  // A complete code submits itself, whether typed, pasted or filled from the email by the device.
  UpdatedCode: ($, message) => {
    const model = $.model
    const { value } = message

    const next = Predicate.isTagged(model.stage, "AwaitingCode")
      ? verifyCode({
          stage: { ...model.stage, code: value.replace(/\D/g, "").slice(0, CODE_LENGTH) },
        })
      : { model }

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  SubmittedCode: ($) => {
    const next = verifyCode($.model)
    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ClickedResend: ($) => {
    const model = $.model
    const { language } = $.props

    const next =
      Predicate.isTagged(model.stage, "AwaitingCode") &&
      !model.stage.isBusy &&
      model.stage.canResend
        ? {
            model: { stage: { ...model.stage, isBusy: true, notice: null } },
            commands: [ResendCode.make({ pending: model.stage.pending, language })],
          }
        : { model }

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ClickedUseDifferentEmail: ($) => {
    const model = $.model

    const next = Predicate.isTagged(model.stage, "AwaitingCode")
      ? {
          model: { stage: enteringEmail(model.stage.pending.email) },
          commands: [FocusField.make({ id: EMAIL_FIELD_ID })],
        }
      : { model }

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  UpdatedName: ($, message) => {
    const model = $.model
    const { value } = message

    const next = Predicate.isTagged(model.stage, "Onboarding")
      ? { model: { stage: { ...model.stage, name: value } } }
      : { model }
    return $.set(next.model)
  },
  SubmittedName: ($) => {
    const model = $.model
    const { language } = $.props

    const next =
      Predicate.isTagged(model.stage, "Onboarding") && !model.stage.isSaving
        ? {
            model: { stage: { ...model.stage, isSaving: true, error: null } },
            commands: [CompleteOnboarding.make({ name: model.stage.name, language })],
          }
        : { model }

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  ClickedSignOut: ($) => {
    const next = signOut($.model)
    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  CompletedRestoreSession: ($, message) => {
    const model = $.model
    const { session } = message

    const next = RestoredSession.match(session, {
      SignedOut: () =>
        Predicate.isTagged(model.stage, "Restoring") || isSignedIn(model)
          ? { model: { stage: enteringEmail() } }
          : { model },
      AwaitingCode: ({ pending, canResend }) =>
        canResend
          ? {
              model: { stage: awaitingCode({ pending, canResend }) },
              commands: [FocusField.make({ id: CODE_FIELD_ID })],
            }
          : sentCode(pending),
      SignedIn: ({ name, connection }) => ({
        model: { stage: signedIn(name, connection) },
        commands: EffectArray.filter([CheckConnection.make()], () => connection === "Checking"),
      }),
      FailedLink: () => ({
        model: {
          stage: enteringEmail("", "LinkFailed"),
        },
      }),
    })

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  SucceededSendCode: ($, message) => {
    const { pending } = message

    const next = sentCode(pending)
    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  FailedSendCode: ($, message) => {
    const model = $.model
    const { error } = message

    const next = Predicate.isTagged(model.stage, "EnteringEmail")
      ? { model: { stage: { ...model.stage, isSending: false, error } } }
      : { model }
    return $.set(next.model)
  },
  SucceededResendCode: ($, message) => {
    const model = $.model
    const { pending } = message

    const next = Predicate.isTagged(model.stage, "AwaitingCode")
      ? sentCode(pending, "CodeResent")
      : { model }
    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  FailedResendCode: ($, message) => {
    const model = $.model
    const { error } = message

    const next = Predicate.isTagged(model.stage, "AwaitingCode")
      ? { model: { stage: { ...model.stage, isBusy: false, notice: error } } }
      : { model }
    return $.set(next.model)
  },
  CompletedWaitForResendCooldown: ($, message) => {
    const model = $.model
    const { sentAt } = message

    const next =
      Predicate.isTagged(model.stage, "AwaitingCode") && model.stage.pending.sentAt === sentAt
        ? { model: { stage: { ...model.stage, canResend: true } } }
        : { model }
    return $.set(next.model)
  },
  SucceededVerifyCode: ($, message) => {
    const { name } = message

    return $.set({ stage: signedIn(name) }).run(
      name === null ? FocusField.make({ id: NAME_FIELD_ID }) : ReloadPage.make(),
    )
  },
  // A wrong code is cleared so the next attempt starts from an empty field.
  FailedVerifyCode: ($, message) => {
    const model = $.model
    const { error } = message

    const next = Predicate.isTagged(model.stage, "AwaitingCode")
      ? {
          model: { stage: { ...model.stage, code: "", isBusy: false, notice: error } },
          commands: [FocusField.make({ id: CODE_FIELD_ID })],
        }
      : { model }

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  SucceededCompleteOnboarding: ($, message) => {
    const { name } = message

    return $.set({ stage: signedIn(name) }).emit(OutMessage.CompletedOnboarding())
  },
  FailedCompleteOnboarding: ($, message) => {
    const model = $.model
    const { error } = message

    const next = Predicate.isTagged(model.stage, "Onboarding")
      ? { model: { stage: { ...model.stage, isSaving: false, error } } }
      : { model }
    return $.set(next.model)
  },
  SucceededSignOut: ($) => {
    return $.set({ stage: enteringEmail() })
  },
  FailedSignOut: ($) => {
    const model = $.model

    const next = Predicate.isTagged(model.stage, "SignedIn")
      ? { model: { stage: { ...model.stage, isSigningOut: false } } }
      : { model }
    return $.set(next.model)
  },
  CompletedFocusField: ($) => {
    const model = $.model

    return $.set(model)
  },
  CompletedReloadPage: ($) => {
    const model = $.model

    return $.set(model)
  },
})
