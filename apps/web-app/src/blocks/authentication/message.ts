import { Schema } from "effect"
import { UiSchema } from "effect/ui"

import { SessionState } from "../../session-access"
import { AuthenticationNotice, PendingCode } from "./model"

export const RestoredSession = UiSchema.TaggedEnum({
  SignedOut: {},
  AwaitingCode: { pending: PendingCode, canResend: Schema.Boolean },
  SignedIn: { name: Schema.NullOr(Schema.String), connection: SessionState.fields.status },
  /** The emailed link couldn't sign in: expired, already used, or opened in another browser. */
  FailedLink: {},
})

export const Message = UiSchema.TaggedEnum({
  UpdatedEmail: { value: Schema.String },
  SubmittedEmail: {},
  UpdatedCode: { value: Schema.String },
  SubmittedCode: {},
  ClickedResend: {},
  ClickedUseDifferentEmail: {},
  UpdatedName: { value: Schema.String },
  SubmittedName: {},
  ClickedSignOut: {},
  CompletedRestoreSession: { session: RestoredSession },
  ChangedSessionAccess: { state: SessionState },
  ChangedConnection: {},
  SwitchedAccount: {},
  SucceededSendCode: { pending: PendingCode },
  FailedSendCode: { error: AuthenticationNotice },
  SucceededResendCode: { pending: PendingCode },
  FailedResendCode: { error: AuthenticationNotice },
  CompletedWaitForResendCooldown: { sentAt: Schema.Finite },
  SucceededVerifyCode: { name: Schema.NullOr(Schema.String) },
  FailedVerifyCode: { error: AuthenticationNotice },
  SucceededCompleteOnboarding: { name: Schema.String },
  FailedCompleteOnboarding: { error: AuthenticationNotice },
  SucceededSignOut: {},
  FailedSignOut: {},
  CompletedFocusField: {},
  CompletedReloadPage: {},
})

export const OutMessage = UiSchema.TaggedEnum({
  /** A new account got its profile: the app takes them to fill in the rest. */
  CompletedOnboarding: {},
})
