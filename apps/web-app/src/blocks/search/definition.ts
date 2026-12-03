import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { SearchQuery } from "../../app/search-query"
import { Message } from "./message"
import { Model } from "./model"

export const SearchDefinition = Html.component({
  name: "Search",
  props: Schema.Struct({
    language: SupportedLanguage,
    query: SearchQuery,
    maybeToday: Schema.Option(Schema.DateTimeUtc),
  }),
  model: Model,
  message: Message,
  restore: false,
})
