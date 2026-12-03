import type { InformationVisibility } from "@gororobas/domain/common/enums"
import { gazetteerPlaceLabel } from "@gororobas/domain/places/domain"
import {
  ProfileLocationData,
  ProfileLocationPlaceInput as PlaceInput,
} from "@gororobas/domain/profiles/locations"
import { DateTime, Array as EffectArray, Option, Order, Result } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiStruct } from "effect/ui"

import { DeviceLocation, elevationWithin } from "../../../../lib/device-location"
import { LoadPlace } from "./command"
import {
  type DateParts,
  DeleteLocation,
  FindMunicipality,
  FocusElement,
  SaveLocation,
} from "./command"
import {
  CONFIRM_DELETE_BUTTON_ID,
  entryMenuButtonId,
  ProfileLocationsEditorComposition,
  placeFieldId,
} from "./composition"
import { OutMessage } from "./message"
import { Form, type FormError, type Model } from "./model"

/** New entries default to how the person shared their latest addition, or to private. */
const defaultVisibility = (model: Model): InformationVisibility =>
  Option.match(AsyncResult.value(model.locations), {
    onNone: () => "PRIVATE",
    onSome: EffectArray.match({
      onEmpty: (): InformationVisibility => "PRIVATE",
      onNonEmpty: (locations) =>
        EffectArray.max(
          locations,
          Order.mapInput(DateTime.Order, (location) => location.createdAt),
        ).visibility,
    }),
  })

const emptyForm = (visibility: InformationVisibility): Form => ({
  maybeEditingId: Option.none(),
  mode: "Place",
  freeText: "",
  maybePlace: Option.none(),
  label: "",
  maybeElevation: Option.none(),
  deviceLookup: "Idle",
  startYear: "",
  startMonth: "",
  isOngoing: true,
  endYear: "",
  endMonth: "",
  visibility,
  isSaving: false,
  maybeError: Option.none(),
})

const datePartsText = (date: ProfileLocationData["startDate"]) =>
  date === null
    ? { year: "", month: "" }
    : { year: String(date.year), month: "month" in date ? String(date.month) : "" }

const editForm = (location: ProfileLocationData): Form => {
  const start = datePartsText(location.startDate)
  const end = datePartsText(location.endDate)

  return {
    ...emptyForm(location.visibility),
    maybeEditingId: Option.some(location.id),
    mode: LocationPlace.guards.FreeText(location.place) ? "FreeText" : "Place",
    freeText: LocationPlace.guards.FreeText(location.place) ? location.place.text : "",
    maybePlace: LocationPlace.guards.KnownPlace(location.place)
      ? Option.fromNullishOr(location.place.gazetteerPlace)
      : Option.none(),
    label: LocationPlace.guards.KnownPlace(location.place) ? (location.place.label ?? "") : "",
    maybeElevation: LocationPlace.guards.KnownPlace(location.place)
      ? Option.fromNullishOr(location.place.elevation)
      : Option.none(),
    startYear: start.year,
    startMonth: start.month,
    isOngoing: location.endDate === null,
    endYear: end.year,
    endMonth: end.month,
  }
}

const LocationPlace = ProfileLocationData.fields.place

const withForm = (model: Model, change: (form: Form) => Form): Model =>
  UiStruct.evolve(model, { maybeForm: Option.map(change) })

/** The entered year and month, or why they can't be saved. */
const dateParts = ({
  year,
  month,
  name,
}: Readonly<{
  year: string
  month: string
  name: "Start" | "End"
}>): Result.Result<Option.Option<DateParts>, FormError> => {
  if (year.trim() === "") {
    return month === "" ? Result.succeed(Option.none()) : Result.fail(`${name}YearMissing` as const)
  }

  const yearNumber = Number(year)
  if (!Number.isInteger(yearNumber) || yearNumber < 1900 || yearNumber > 2100) {
    return Result.fail(`${name}YearInvalid` as const)
  }

  return Result.succeed(
    Option.some({
      year: yearNumber,
      maybeMonth: month === "" ? Option.none() : Option.some(Number(month)),
    }),
  )
}

/**
 * The device's location comes from the application, which reads it when the editor asks. An
 * elevation only applies to a place the device is inside.
 */
export const update = ProfileLocationsEditorComposition.update({
  SucceededLoadLocations: ($, message) => {
    const model = $.model
    const { locations } = message

    return $.set(UiStruct.evolve(model, { locations: () => AsyncResult.success(locations) }))
  },
  FailedLoadLocations: ($, message) => {
    const model = $.model
    const { error } = message

    return $.set(UiStruct.evolve(model, { locations: () => AsyncResult.fail(error) }))
  },

  UpdatedPlaceInput: ($, { value }) => $.evolve({ placeInput: value }),
  ChangedPlaceList: ($, { open }) => $.evolve({ isPlaceListOpen: open }),
  PickedPlace: ($, { id }) => {
    const model = $.model

    if (id === null) {
      return $.set(
        withForm(model, (form) => ({
          ...form,
          maybePlace: Option.none(),
          maybeElevation: Option.none(),
        })),
      ).evolve({ placeInput: "", isPlaceListOpen: false })
    }

    const selected = model.searchResults.find((place) => place.id === id)
    if (selected === undefined) return model

    // A place picked from the device's position already has its outline.
    if (
      Option.exists(model.maybeForm, (form) =>
        Option.exists(form.maybePlace, (place) => place.id === selected.id),
      )
    ) {
      return $.evolve({ placeInput: gazetteerPlaceLabel(selected), isPlaceListOpen: false })
    }

    return $.set(
      withForm(model, (form) => ({
        ...form,
        maybeElevation: Option.none(),
        maybeError: Option.none(),
      })),
    )
      .evolve({ placeInput: gazetteerPlaceLabel(selected), isPlaceListOpen: false })
      .run(LoadPlace.make({ id: selected.id }))
  },
  ClickedAddLocation: ($) =>
    $.evolve({
      maybeForm: Option.some(emptyForm(defaultVisibility($.model))),
      searchResults: [],
      placeInput: "",
      isPlaceListOpen: false,
      maybeConfirmingDeleteId: Option.none(),
    }).run(FocusElement.make({ id: placeFieldId("Place") })),
  ClickedEditLocation: ($, { id }) => {
    const location = Option.flatMap(AsyncResult.value($.model.locations), (locations) =>
      EffectArray.findFirst(locations, (candidate) => candidate.id === id),
    )

    return Option.match(location, {
      onNone: () => $.model,
      onSome: (existing) => {
        const form = editForm(existing)

        return $.evolve({
          maybeForm: Option.some(form),
          searchResults: Option.toArray(form.maybePlace),
          placeInput: Option.match(form.maybePlace, {
            onNone: () => "",
            onSome: gazetteerPlaceLabel,
          }),
          isPlaceListOpen: false,
          maybeConfirmingDeleteId: Option.none(),
        }).run(FocusElement.make({ id: placeFieldId(form.mode) }))
      },
    })
  },
  ClickedCancelForm: ($) => {
    const model = $.model

    return $.set(UiStruct.evolve(model, { maybeForm: () => Option.none() }))
  },
  ChoseMode: ($, message) => {
    const model = $.model
    const { mode } = message

    return $.set(withForm(model, (form) => ({ ...form, mode, maybeError: Option.none() }))).run(
      FocusElement.make({ id: placeFieldId(mode) }),
    )
  },
  ToggledOngoing: ($, message) => {
    const model = $.model
    const { isOngoing } = message

    return $.set(withForm(model, (form) => ({ ...form, isOngoing })))
  },
  UpdatedFreeText: ($, message) => {
    const model = $.model
    const { value } = message

    return $.set(withForm(model, (form) => ({ ...form, freeText: value })))
  },
  UpdatedLabel: ($, message) => {
    const model = $.model
    const { value } = message

    return $.set(withForm(model, (form) => ({ ...form, label: value })))
  },
  UpdatedDate: ($, message) => {
    const model = $.model
    const { field, value } = message

    return $.set(withForm(model, (form) => ({ ...form, [field]: value })))
  },
  ChoseVisibility: ($, message) => {
    const model = $.model
    const { visibility } = message

    return $.set(withForm(model, (form) => ({ ...form, visibility })))
  },
  ClickedRemoveElevation: ($) => {
    const model = $.model

    return $.set(withForm(model, (form) => ({ ...form, maybeElevation: Option.none() })))
  },

  SucceededSearchPlaces: ($, message) => {
    const model = $.model
    const { places } = message

    return $.set(UiStruct.evolve(model, { searchResults: () => places }))
  },
  FailedSearchPlaces: ($) => {
    const model = $.model

    return $.set(model)
  },
  SucceededLoadPlace: ($, message) => {
    const model = $.model
    const { place } = message
    const { deviceLocation } = $.props

    return $.set(
      withForm(model, (form) => ({
        ...form,
        maybePlace: Option.some(place),
        maybeElevation: elevationWithin(deviceLocation, place.geometry),
      })),
    )
  },
  FailedLoadPlace: ($) => {
    const model = $.model

    return $.set(
      withForm(model, (form) => ({
        ...form,
        maybeError: Option.some("PlaceLoadFailed"),
      })),
    )
  },

  ClickedUseDeviceLocation: ($) => {
    const model = $.model

    return $.set(withForm(model, (form) => ({ ...form, deviceLookup: "Locating" }))).emit(
      OutMessage.RequestedDeviceLocation(),
    )
  },
  SucceededFindMunicipality: ($, { place }) =>
    $.set(
      withForm($.model, (form) => ({
        ...form,
        mode: "Place",
        maybePlace: Option.some(place),
        maybeElevation: elevationWithin($.props.deviceLocation, place.geometry),
        deviceLookup: "Idle",
        maybeError: Option.none(),
      })),
    ).evolve({
      searchResults: [place],
      placeInput: gazetteerPlaceLabel(place),
      isPlaceListOpen: false,
    }),
  InformedOfDeviceLocation: ($) => {
    if (!Option.exists($.model.maybeForm, (form) => form.deviceLookup === "Locating")) {
      return $.model
    }

    return DeviceLocation.match($.props.deviceLocation, {
      Unrequested: () => $.model,
      Locating: () => $.model,
      Located: ({ coordinates }) => $.run(FindMunicipality.make({ coordinates })),
      Unavailable: () =>
        $.set(withForm($.model, (form) => ({ ...form, deviceLookup: "Unavailable" }))),
    })
  },
  FailedFindMunicipality: ($, message) => {
    const model = $.model
    const { reason } = message

    return $.set(withForm(model, (form) => ({ ...form, deviceLookup: reason })))
  },

  CompletedFocusElement: ($) => {
    const model = $.model

    return $.set(model)
  },

  SubmittedForm: ($) => {
    const model = $.model

    const next = Option.match(model.maybeForm, {
      onNone: () => ({ model }),
      onSome: (form) => {
        const fail = (error: FormError) => ({
          model: withForm(model, (current) => ({ ...current, maybeError: Option.some(error) })),
        })
        const start = dateParts({ year: form.startYear, month: form.startMonth, name: "Start" })
        if (Result.isFailure(start)) return fail(start.failure)
        const end = form.isOngoing
          ? Result.succeed(Option.none<DateParts>())
          : dateParts({ year: form.endYear, month: form.endMonth, name: "End" })
        if (Result.isFailure(end)) return fail(end.failure)

        if (form.mode === "FreeText" && form.freeText.trim() === "") {
          return fail("FreeTextMissing")
        }
        if (form.mode === "Place" && Option.isNone(form.maybePlace)) {
          return fail("PlaceMissing")
        }

        const place =
          form.mode === "FreeText" || Option.isNone(form.maybePlace)
            ? PlaceInput.cases.FreeText.make({ text: form.freeText.trim() })
            : PlaceInput.cases.GazetteerPlace.make({
                gazetteerPlaceId: form.maybePlace.value.id,
                label: Option.filter(Option.some(form.label.trim()), (label) => label !== ""),
                elevation: form.maybeElevation,
              })

        return {
          model: withForm(model, (current) => ({
            ...current,
            isSaving: true,
            maybeError: Option.none(),
          })),
          commands: [
            SaveLocation.make({
              maybeId: form.maybeEditingId,
              draft: {
                place,
                maybeStart: start.success,
                maybeEnd: end.success,
                visibility: form.visibility,
              },
            }),
          ],
        }
      },
    })

    return $.set(next.model).run(...("commands" in next ? (next.commands ?? []) : []))
  },
  SucceededSaveLocation: ($) => {
    const model = $.model

    return $.set(
      UiStruct.evolve(model, {
        maybeForm: () => Option.none(),
        reloadCount: (count) => count + 1,
      }),
    )
  },
  FailedSaveLocation: ($, message) => {
    const model = $.model
    const { error } = message

    return $.set(
      withForm(model, (form) => ({
        ...form,
        isSaving: false,
        maybeError: Option.some(error),
      })),
    )
  },

  ClickedDeleteLocation: ($, message) => {
    const model = $.model
    const { id } = message

    return $.set(
      UiStruct.evolve(model, {
        maybeConfirmingDeleteId: () => Option.some(id),
        maybeListError: () => Option.none(),
      }),
    ).run(FocusElement.make({ id: CONFIRM_DELETE_BUTTON_ID }))
  },
  CancelledDeleteLocation: ($) => {
    const model = $.model

    return $.set(UiStruct.evolve(model, { maybeConfirmingDeleteId: () => Option.none() })).run(
      ...EffectArray.fromOption(
        Option.map(model.maybeConfirmingDeleteId, (id) =>
          FocusElement.make({ id: entryMenuButtonId(id) }),
        ),
      ),
    )
  },
  ConfirmedDeleteLocation: ($, message) => {
    const model = $.model
    const { id } = message

    return $.set(
      UiStruct.evolve(model, {
        maybeConfirmingDeleteId: () => Option.none(),
        maybeDeletingId: () => Option.some(id),
        maybeListError: () => Option.none(),
      }),
    ).run(DeleteLocation.make({ id }))
  },
  SucceededDeleteLocation: ($) => {
    const model = $.model

    return $.set(
      UiStruct.evolve(model, {
        maybeDeletingId: () => Option.none(),
        reloadCount: (count) => count + 1,
      }),
    )
  },
  FailedDeleteLocation: ($) => {
    const model = $.model

    return $.set(
      UiStruct.evolve(model, {
        maybeDeletingId: () => Option.none(),
        maybeListError: () => Option.some("DeleteFailed" as const),
      }),
    )
  },
})
