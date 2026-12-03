import {
  AuthSessionSummary,
  NonEmptyTrimmedString,
  ProfileId,
  SignInPersonaInput,
  SignUpProfileInput,
} from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, Effect, Option, Schema, Stream } from "effect"
import { Command, Subscription, UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"

import { AppRoute } from "../routes.js"
import { ClaimsApiClientService } from "../services/api-client-service.js"
import { JazzSessionService } from "../services/jazz-session-service.js"
import {
  appButton,
  appCard,
  appDrawer,
  appText,
  borderWidth,
  controlSize,
  fontSize,
  fontWeight,
  layer,
  measure,
  profileAvatar,
  radius,
  space,
  toneColors,
  toneStyle,
  tones,
} from "../ui/index.js"

const headerBarStyle = Style.make({
  position: "sticky",
  top: space[0],
  zIndex: layer.header,
  backgroundColor: toneColors.backgroundCard,
  borderBlockEndWidth: borderWidth.hairline,
  borderBlockEndStyle: "solid",
  borderBlockEndColor: toneColors.border,
  paddingBlock: space[3],
  paddingInline: space[4],
})

const headerInnerStyle = Style.make({
  maxInlineSize: measure.page,
  marginInline: "auto",
  display: "flex",
  alignItems: "center",
  gap: space[3],
})

const brandLinkStyle = Style.make({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  inlineSize: controlSize.lg,
  blockSize: controlSize.lg,
  textDecoration: "none",
  fontSize: fontSize.xl,
})

const searchPillStyle = Style.make({
  flexGrow: 1,
  display: "flex",
  alignItems: "center",
  blockSize: controlSize.md,
  paddingInline: space[4],
  borderRadius: radius.full,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.border,
  backgroundColor: tones.neutral.shade[100],
  color: toneColors.foregroundMuted,
  fontSize: fontSize.footnote,
  textDecoration: "none",
})

const signInPillStyle = Style.make({
  flexShrink: 0,
  paddingBlock: space[2],
  paddingInline: space[3],
  borderRadius: radius.full,
  borderWidth: borderWidth.strong,
  borderStyle: "solid",
  borderColor: tones.primary.controlBorder,
  backgroundColor: "transparent",
  color: toneColors.foreground,
  fontSize: fontSize.footnote,
  fontWeight: fontWeight.medium,
  cursor: "pointer",
})

const personaRowStyle = Style.make({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[2],
})

const stackStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[3],
})

const formFieldStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[1],
})

const textInputStyle = Style.make({
  inlineSize: "100%",
  paddingBlock: space[2],
  paddingInline: space[3],
  borderRadius: radius.md,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.controlBorder,
  backgroundColor: toneColors.background,
  color: toneColors.foreground,
  fontSize: fontSize.regular,
})

const HeaderMessage = UiSchema.TaggedEnum({
  LoadedSession: { summary: AuthSessionSummary },
  UpdatedSyncStatus: { status: Schema.String },
  OpenedSwitcher: {},
  ClosedSwitcher: {},
  ClickedPersona: { profileId: ProfileId },
  ClickedSignOut: {},
  UpdatedSignUpHandle: { value: Schema.String },
  UpdatedSignUpName: { value: Schema.String },
  UpdatedSignUpLocation: { value: Schema.String },
  SubmittedSignUp: {},
  ReportedError: { message: Schema.String },
})

const HeaderEvent = UiSchema.TaggedEnum({
  SessionUpdated: { summary: AuthSessionSummary },
})

class LoadSessionCommand extends Command.Service<LoadSessionCommand>()("claims/LoadSession", {
  success: HeaderMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService

      return () =>
        api.auth.getSession().pipe(
          Effect.match({
            onSuccess: (summary) => HeaderMessage.LoadedSession({ summary }),
            onFailure: (err) => HeaderMessage.ReportedError({ message: String(err) }),
          }),
        )
    }),
  )
}

class SignInPersonaCommand extends Command.Service<SignInPersonaCommand>()("claims/SignInPersona", {
  args: { profileId: ProfileId },
  success: HeaderMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService
      const jazz = yield* JazzSessionService

      return ({ profileId }) =>
        api.auth
          .signInPersona({
            payload: SignInPersonaInput.make({ profileId }),
          })
          .pipe(
            Effect.tap(() => jazz.refreshSession),
            Effect.match({
              onSuccess: (summary) => HeaderMessage.LoadedSession({ summary }),
              onFailure: (err) => HeaderMessage.ReportedError({ message: String(err) }),
            }),
          )
    }),
  )
}

class SignOutCommand extends Command.Service<SignOutCommand>()("claims/SignOut", {
  success: HeaderMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService
      const jazz = yield* JazzSessionService

      return () =>
        api.auth.signOut().pipe(
          Effect.tap(() => jazz.refreshSession),
          Effect.match({
            onSuccess: (summary) => HeaderMessage.LoadedSession({ summary }),
            onFailure: (err) => HeaderMessage.ReportedError({ message: String(err) }),
          }),
        )
    }),
  )
}

class SignUpCommand extends Command.Service<SignUpCommand>()("claims/SignUp", {
  args: {
    handle: Schema.String,
    name: Schema.String,
    location: Schema.String,
  },
  success: HeaderMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ClaimsApiClientService
      const jazz = yield* JazzSessionService

      return ({ handle, name, location }) => {
        const handleOpt = Schema.decodeOption(NonEmptyTrimmedString)(handle)

        const nameOpt = Schema.decodeOption(NonEmptyTrimmedString)(name)

        if (Option.isNone(handleOpt) || Option.isNone(nameOpt)) {
          return Effect.succeed(
            HeaderMessage.ReportedError({
              message: "Informe identificador (@handle) e nome para criar conta.",
            }),
          )
        }

        return api.auth
          .signUpProfile({
            payload: SignUpProfileInput.make({
              handle: handleOpt.value,
              name: nameOpt.value,
              bio: Option.none(),
              location: Schema.decodeOption(NonEmptyTrimmedString)(location),
            }),
          })
          .pipe(
            Effect.andThen(() => api.auth.getSession()),
            Effect.tap(() => jazz.refreshSession),
            Effect.match({
              onSuccess: (summary) => HeaderMessage.LoadedSession({ summary }),
              onFailure: (err) => HeaderMessage.ReportedError({ message: String(err) }),
            }),
          )
      }
    }),
  )
}

export const AppHeaderLayers = [
  LoadSessionCommand.layer,
  SignInPersonaCommand.layer,
  SignOutCommand.layer,
  SignUpCommand.layer,
] as const

const HeaderModel = Schema.Struct({
  session: Schema.OptionFromNullOr(AuthSessionSummary),
  syncStatus: Schema.String,
  isSwitcherOpen: Schema.Boolean,
  signUpHandle: Schema.String,
  signUpName: Schema.String,
  signUpLocation: Schema.String,
  errorText: Schema.OptionFromNullOr(Schema.String),
})

type HeaderModel = typeof HeaderModel.Type

const renderSignUpCard = (
  h: Html.H<typeof HeaderMessage.Type>,
  model: HeaderModel,
): View.Input<typeof HeaderMessage.Type> =>
  appCard(h, {
    kind: "card",
    children: [
      h.form
        .pipe(css(stackStyle))
        .on("submit", HeaderMessage.SubmittedSignUp(), { preventDefault: true })
        .children(
          appText(h, {
            element: "h3",
            appearance: "footnote",
            weight: "bold",
            children: ["Criar nova conta na comunidade"],
          }),
          h.div.pipe(css(formFieldStyle)).children(
            appText(h, { element: "label", appearance: "caption", children: ["Nome"] }),
            h.input
              .attr("type", "text")
              .attr("placeholder", "Ex.: Maria da Roça")
              .value(model.signUpName)
              .pipe(css(textInputStyle))
              .on("input", ({ value }) => HeaderMessage.UpdatedSignUpName({ value })),
          ),
          h.div.pipe(css(formFieldStyle)).children(
            appText(h, {
              element: "label",
              appearance: "caption",
              children: ["Identificador (@handle)"],
            }),
            h.input
              .attr("type", "text")
              .attr("placeholder", "Ex.: maria-roca")
              .value(model.signUpHandle)
              .pipe(css(textInputStyle))
              .on("input", ({ value }) => HeaderMessage.UpdatedSignUpHandle({ value })),
          ),
          h.div.pipe(css(formFieldStyle)).children(
            appText(h, {
              element: "label",
              appearance: "caption",
              children: ["Região / Município (opcional)"],
            }),
            h.input
              .attr("type", "text")
              .attr("placeholder", "Ex.: Zona da Mata, MG")
              .value(model.signUpLocation)
              .pipe(css(textInputStyle))
              .on("input", ({ value }) => HeaderMessage.UpdatedSignUpLocation({ value })),
          ),
          appButton(h, {
            type: "submit",
            mode: "solid",
            size: "md",
            children: ["Criar conta e entrar"],
          }),
        ),
    ],
  })

const renderSwitcherDrawer = (
  h: Html.H<typeof HeaderMessage.Type>,
  model: HeaderModel,
): View.Input<typeof HeaderMessage.Type> => {
  const personas = Option.match(model.session, {
    onNone: () => [],
    onSome: (s) => s.availablePersonas,
  })

  const activeProfileId = Option.flatMap(model.session, (s) =>
    Option.map(s.currentProfile, (p) => p.profileId),
  )

  return appDrawer(h, {
    open: model.isSwitcherOpen,
    title: "Pessoas & Sessão",
    subtitle: "Escolha uma pessoa migrada do Gel para atribuir novos relatos ou crie outra conta.",
    onClose: () => HeaderMessage.ClosedSwitcher(),
    children: [
      Option.isSome(model.errorText)
        ? appCard(h, {
            kind: "compact",
            tone: "destructive",
            children: [
              appText(h, {
                element: "p",
                appearance: "footnote",
                children: [model.errorText.value],
              }),
            ],
          })
        : undefined,
      Option.isSome(activeProfileId)
        ? appButton(h, {
            mode: "outline",
            size: "sm",
            onClick: () => HeaderMessage.ClickedSignOut(),
            children: ["Sair da conta atual (navegar como visitante)"],
          })
        : undefined,
      appText(h, {
        element: "h3",
        appearance: "footnote",
        weight: "semibold",
        isMuted: true,
        children: [`Contas disponíveis (${personas.length})`],
      }),
      ...EffectArray.map(personas, (persona) => {
        const isCurrent = Option.contains(activeProfileId, persona.profileId)

        return appCard(h, {
          kind: "compact",
          isSelected: isCurrent,
          children: [
            h.div.pipe(css(personaRowStyle)).children(
              profileAvatar(h, { profile: persona }),
              appButton(h, {
                mode: isCurrent ? "tonal" : "solid",
                size: "sm",
                disabled: isCurrent,
                onClick: () => HeaderMessage.ClickedPersona({ profileId: persona.profileId }),
                children: [isCurrent ? "Ativa" : "Usar conta"],
              }),
            ),
          ],
        })
      }),
      renderSignUpCard(h, model),
    ],
  })
}

export const AppHeader = Html.component({
  name: "AppHeader",
  model: HeaderModel,
  message: HeaderMessage,
  events: HeaderEvent,
}).make({
  init: ($) =>
    $.set({
      session: Option.none(),
      syncStatus: "Conectando ao Jazz…",
      isSwitcherOpen: false,
      signUpHandle: "",
      signUpName: "",
      signUpLocation: "",
      errorText: Option.none(),
    }).run(LoadSessionCommand.make()),
  subscriptions: () => [
    Subscription.make(
      "jazz-sync-status",
      Stream.unwrap(
        Effect.gen(function* () {
          const jazz = yield* JazzSessionService

          return jazz.statusStream.pipe(
            Stream.map((status) => HeaderMessage.UpdatedSyncStatus({ status })),
          )
        }),
      ),
    ),
  ],
  update: ($, message) =>
    HeaderMessage.match(message, {
      LoadedSession: ({ summary }) =>
        $.evolve({
          session: Option.some(summary),
          errorText: Option.none(),
          signUpHandle: "",
          signUpName: "",
          signUpLocation: "",
        }).emit(HeaderEvent.SessionUpdated({ summary })),
      UpdatedSyncStatus: ({ status }) => $.evolve({ syncStatus: status }),
      OpenedSwitcher: () => $.evolve({ isSwitcherOpen: true, errorText: Option.none() }),
      ClosedSwitcher: () => $.evolve({ isSwitcherOpen: false, errorText: Option.none() }),
      ClickedPersona: ({ profileId }) =>
        $.evolve({ errorText: Option.none() }).run(SignInPersonaCommand.make({ profileId })),
      ClickedSignOut: () => $.evolve({ errorText: Option.none() }).run(SignOutCommand.make()),
      UpdatedSignUpHandle: ({ value }) => $.evolve({ signUpHandle: value }),
      UpdatedSignUpName: ({ value }) => $.evolve({ signUpName: value }),
      UpdatedSignUpLocation: ({ value }) => $.evolve({ signUpLocation: value }),
      SubmittedSignUp: () =>
        $.evolve({ errorText: Option.none() }).run(
          SignUpCommand.make({
            handle: $.model.signUpHandle,
            name: $.model.signUpName,
            location: $.model.signUpLocation,
          }),
        ),
      ReportedError: ({ message: errMsg }) => $.evolve({ errorText: Option.some(errMsg) }),
    }),
  view: (h, model) => {
    const activeProfile = Option.flatMap(model.session, (s) => s.currentProfile)

    const accountLabel = Option.match(activeProfile, {
      onNone: () => "Entrar",
      onSome: (profile) => `@${profile.handle}`,
    })

    return h.header.pipe(css(headerBarStyle, toneStyle("neutral"))).children(
      h.div.pipe(css(headerInnerStyle)).children(
        h.a
          .attr("href", AppRoute.Home.href())
          .attr("aria-label", `Gororobas · ${model.syncStatus}`)
          .pipe(css(brandLinkStyle))
          .children("🌱"),
        h.a
          .attr("href", AppRoute.Home.href())
          .pipe(css(searchPillStyle))
          .children("Buscar plantas"),
        h.button
          .attr("type", "button")
          .pipe(css(signInPillStyle))
          .on("click", () => HeaderMessage.OpenedSwitcher())
          .children(accountLabel),
      ),
      renderSwitcherDrawer(h, model),
    )
  },
})
