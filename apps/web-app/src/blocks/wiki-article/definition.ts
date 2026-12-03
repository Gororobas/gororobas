import { SupportedLanguage } from "@gororobas/domain/common/enums"
import { WikiArticleLookup } from "@gororobas/domain/wiki/domain"
import { Schema } from "effect"
import { Html } from "effect/ui/html"

import { WikiArticleTab } from "../../app/route"
import { Message } from "./message"
import { Model } from "./model"

export const WikiArticleDefinition = Html.component({
  name: "WikiArticle",
  props: Schema.Struct({
    lookup: WikiArticleLookup,
    language: SupportedLanguage,
    tab: WikiArticleTab,
    isSignedIn: Schema.Boolean,
    maybeToday: Schema.Option(Schema.DateTimeUtc),
  }),
  model: Model,
  message: Message,
  restore: false,
})
