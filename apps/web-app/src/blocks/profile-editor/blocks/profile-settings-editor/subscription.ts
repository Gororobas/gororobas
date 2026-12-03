import { Effect, Stream } from "effect"
import { Subscription } from "effect/ui"

import { GororobasApiClient } from "../../../../api-client"
import { ProfileSettingsEditorDefinition } from "./definition"
import { Message } from "./message"

export const subscriptions = ProfileSettingsEditorDefinition.subscriptions(({ model }) => [
  (() => {
    const dependencies = { reloadCount: model.reloadCount }

    return Subscription.make("LoadMyProfileSettings", [dependencies.reloadCount], () =>
      Stream.unwrap(
        Effect.gen(function* () {
          const api = yield* GororobasApiClient

          return Stream.fromEffect(
            api.people.getMyProfile().pipe(
              Effect.filterOrFail(
                (profile) => !(profile === null),
                (_profile) => "ProfileMissing",
              ),
              Effect.match({
                onFailure: (error) => Message.FailedLoadProfile({ error: { cause: error } }),
                onSuccess: (profile) => Message.SucceededLoadProfile({ profile }),
              }),
            ),
          )
        }),
      ),
    )
  })(),
  (() => {
    const dependencies = { reloadCount: model.reloadCount }

    return Subscription.make("LoadMyAccount", [dependencies.reloadCount], () =>
      Stream.unwrap(
        Effect.gen(function* () {
          const api = yield* GororobasApiClient

          return Stream.fromEffect(
            api.people.getMyAccount().pipe(
              Effect.match({
                onFailure: (error) => Message.FailedLoadAccount({ error: { cause: error } }),
                onSuccess: (account) => Message.SucceededLoadAccount({ account }),
              }),
            ),
          )
        }),
      ),
    )
  })(),
])
