import { WhosOnFirstId } from "@gororobas/domain/common/external-identifiers"
import { ProfileLocationId } from "@gororobas/domain/common/ids"
import type { PartialDate } from "@gororobas/domain/common/utils/dates"
import { Coordinates } from "@gororobas/domain/places/geometry"
import { ProfileLocationPayload } from "@gororobas/domain/profiles/locations"
import { Effect, Layer, Option, Predicate, Schema } from "effect"
import { Command } from "effect/ui"

import { GororobasApiClient } from "../../../../api-client"
import { Message } from "./message"

export class LoadPlace extends Command.Service<LoadPlace>()("profile-locations-editor/LoadPlace", {
  args: { id: WhosOnFirstId },
  success: Schema.Union([Message.cases.SucceededLoadPlace, Message.cases.FailedLoadPlace]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ id }) =>
        api.places.getGazetteerPlace({ params: { id } }).pipe(
          Effect.match({
            onFailure: () => Message.FailedLoadPlace(),
            onSuccess: (place) => Message.SucceededLoadPlace({ place }),
          }),
        )
    }),
  )
}

/**
 * Finds the municipality around the device. The coordinates only travel to the server's lookup,
 * which doesn't keep them.
 */
export class FindMunicipality extends Command.Service<FindMunicipality>()(
  "profile-locations-editor/FindMunicipality",
  {
    args: { coordinates: Coordinates },
    success: Schema.Union([
      Message.cases.SucceededFindMunicipality,
      Message.cases.FailedFindMunicipality,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ coordinates }) =>
        api.places.findMunicipalityContaining({ payload: coordinates }).pipe(
          Effect.map((place) => Message.SucceededFindMunicipality({ place })),
          Effect.catchTag("GazetteerPlaceNotFoundError", () =>
            Effect.succeed(Message.FailedFindMunicipality({ reason: "OutsideGazetteer" })),
          ),
          Effect.orElseSucceed(() => Message.FailedFindMunicipality({ reason: "Unavailable" })),
        )
    }),
  )
}

/** Moves focus where the next step happens, such as the form's first field once it opens. */
export class FocusElement extends Command.Service<FocusElement>()(
  "profile-locations-editor/FocusElement",
  {
    args: { id: Schema.String },
    success: Message.cases.CompletedFocusElement,
  },
) {
  static readonly layer = this.toLayer(({ id }) =>
    // The element may be gone by now, such as when the form closed meanwhile.
    Effect.sync(() => document.getElementById(id)?.focus()).pipe(
      Effect.as(Message.CompletedFocusElement()),
    ),
  )
}

/** A year, and optionally a month: how precisely people remember when they lived somewhere. */
export const DateParts = Schema.Struct({ year: Schema.Int, maybeMonth: Schema.Option(Schema.Int) })
export type DateParts = typeof DateParts.Type

/** An entry before its dates get the device's timezone. */
export const LocationDraft = Schema.Struct({
  place: ProfileLocationPayload.fields.place,
  maybeStart: Schema.Option(DateParts),
  maybeEnd: Schema.Option(DateParts),
  visibility: ProfileLocationPayload.fields.visibility,
})

export type LocationDraft = typeof LocationDraft.Type

const toPartialDate = (parts: DateParts, timezone: string): PartialDate =>
  Option.match(parts.maybeMonth, {
    onNone: () => ({ precision: "year", year: parts.year, timezone }),
    onSome: (month) => ({ precision: "month", year: parts.year, month, timezone }),
  })

export class SaveLocation extends Command.Service<SaveLocation>()(
  "profile-locations-editor/SaveLocation",
  {
    args: { maybeId: Schema.Option(ProfileLocationId), draft: LocationDraft },
    success: Schema.Union([Message.cases.SucceededSaveLocation, Message.cases.FailedSaveLocation]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ maybeId, draft }) => {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

        const payload: ProfileLocationPayload = {
          place: draft.place,
          startDate: Option.map(draft.maybeStart, (parts) => toPartialDate(parts, timezone)),
          endDate: Option.map(draft.maybeEnd, (parts) => toPartialDate(parts, timezone)),
          visibility: draft.visibility,
        }

        const toMessage = Effect.match({
          onFailure: (error: { readonly _tag: string }) =>
            Message.FailedSaveLocation({
              error: Predicate.isTagged(error, "InvalidProfileLocationDatesError")
                ? "EndBeforeStart"
                : "SaveFailed",
            }),
          onSuccess: () => Message.SucceededSaveLocation(),
        })

        return Option.match(maybeId, {
          onNone: () => api.profiles.addMyLocation({ payload }).pipe(toMessage),
          onSome: (id) =>
            api.profiles.updateMyLocation({ params: { id }, payload }).pipe(toMessage),
        })
      }
    }),
  )
}

export class DeleteLocation extends Command.Service<DeleteLocation>()(
  "profile-locations-editor/DeleteLocation",
  {
    args: { id: ProfileLocationId },
    success: Schema.Union([
      Message.cases.SucceededDeleteLocation,
      Message.cases.FailedDeleteLocation,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* GororobasApiClient

      return ({ id }) =>
        api.profiles.deleteMyLocation({ params: { id } }).pipe(
          Effect.match({
            onFailure: () => Message.FailedDeleteLocation(),
            onSuccess: () => Message.SucceededDeleteLocation(),
          }),
        )
    }),
  )
}

export const CommandsLayer = Layer.mergeAll(
  LoadPlace.layer,
  FindMunicipality.layer,
  FocusElement.layer,
  SaveLocation.layer,
  DeleteLocation.layer,
)
