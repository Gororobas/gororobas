import { Schema } from "effect"
import { Duration, Effect, Option, Stream } from "effect"
import { Subscription } from "effect/ui"

import { GororobasApiClient } from "../../../../api-client"
import { DeviceLocation } from "../../../../lib/device-location"
import { ProfileLocationsEditorDefinition } from "./definition"
import { Message } from "./message"

/** Lets fast typing settle before searching. Each new text interrupts the previous search. */
const TYPING_SETTLE_TIME = Duration.millis(200)

/** Shorter texts match too many places to be useful. */
const MINIMUM_SEARCH_LENGTH = 2

export const subscriptions = ProfileLocationsEditorDefinition.subscriptions(
  ({ model, props: { deviceLocation } }) => [
    Subscription.make(
      "DeviceLocation",
      [Schema.encodeSync(Schema.fromJsonString(DeviceLocation))(deviceLocation)],
      () => Stream.make(Message.InformedOfDeviceLocation()),
    ),
    (() => {
      const dependencies = { reloadCount: model.reloadCount }

      return Subscription.make("LoadMyLocations", [dependencies.reloadCount], () =>
        Stream.unwrap(
          Effect.gen(function* () {
            const api = yield* GororobasApiClient

            return Stream.fromEffect(
              api.profiles.listMyLocations().pipe(
                Effect.match({
                  onFailure: (error) => Message.FailedLoadLocations({ error: { cause: error } }),
                  onSuccess: (locations) => Message.SucceededLoadLocations({ locations }),
                }),
              ),
            )
          }),
        ),
      )
    })(),
    (() => {
      const dependencies = {
        maybeText: Option.filter(
          Option.map(model.maybeForm, () => model.placeInput.trim()),
          (text) =>
            text.length >= MINIMUM_SEARCH_LENGTH &&
            Option.exists(model.maybeForm, (form) => form.mode === "Place"),
        ),
      }

      return Subscription.make(
        "SearchGazetteerPlaces",
        [Option.getOrNull(dependencies.maybeText)],
        () =>
          Stream.unwrap(
            Effect.gen(function* () {
              const api = yield* GororobasApiClient
              const { maybeText } = dependencies

              return Option.match(maybeText, {
                onNone: () => Stream.empty,
                onSome: (text) =>
                  Stream.fromEffect(
                    Effect.sleep(TYPING_SETTLE_TIME).pipe(
                      Effect.andThen(api.places.searchGazetteerPlaces({ query: { text } })),
                      Effect.match({
                        onFailure: () => Message.FailedSearchPlaces(),
                        onSuccess: (places) => Message.SucceededSearchPlaces({ places }),
                      }),
                    ),
                  ),
              })
            }),
          ),
      )
    })(),
  ],
)
