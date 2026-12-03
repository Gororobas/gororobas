import { Option } from "effect"
import { AsyncResult } from "effect/reactivity"

import { ProfileLocationsEditorComposition } from "./composition"

export const init = ProfileLocationsEditorComposition.init((_$) => {
  return {
    locations: AsyncResult.initial(true),
    reloadCount: 0,
    placeInput: "",
    isPlaceListOpen: false,
    maybeForm: Option.none(),
    searchResults: [],
    maybeConfirmingDeleteId: Option.none(),
    maybeDeletingId: Option.none(),
    maybeListError: Option.none(),
  }
})
