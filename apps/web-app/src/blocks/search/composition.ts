import type { Component } from "effect/ui"

import { SearchDefinition } from "./definition"

export const SearchComposition = SearchDefinition
export type SearchViewBuilder = Component.Helper<typeof SearchComposition>
