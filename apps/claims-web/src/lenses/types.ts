import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { ClaimType } from "@gororobas/claims-domain"
import type { Effect, Option } from "effect"

import type { LensId } from "../routes.js"
import type { ArticleDataBundle } from "../services/jazz-session-service.js"

export interface PropertyRenderPayload<Msg> {
  readonly id: string
  readonly title: string
  readonly sourceCount: number
  readonly hasMultiplePerspectives: boolean
  readonly summaryText: string
  readonly quickAddClaimType: Option.Option<ClaimType>
  readonly renderOverview: (h: Html.H<Msg>, onInspect: () => Msg) => View.Input<Msg>
  readonly renderSheet: (h: Html.H<Msg>, onQuickAdd: (tag: ClaimType) => Msg) => View.Input<Msg>
}

export interface PropertyDefinition<Msg> {
  readonly id: string
  readonly title: string
  readonly project: (bundle: ArticleDataBundle) => PropertyRenderPayload<Msg>
  readonly evaluate: (bundle: ArticleDataBundle) => Effect.Effect<PropertyRenderPayload<Msg>>
}

export interface LensSectionSpec {
  readonly id: string
  readonly title: string
  readonly propertyIds: ReadonlyArray<string>
}

export interface HeaderChipItem {
  readonly label: string
  readonly appearance: "tag" | "subtle" | "accent"
}

export interface LensHeaderPayload<Msg> {
  readonly eyebrow: string
  readonly title: string
  readonly subtitle: string
  readonly chips: ReadonlyArray<HeaderChipItem>
  readonly drawerTitle: string
  readonly drawerSubtitle: string
  readonly renderDrawerBody: (h: Html.H<Msg>) => ReadonlyArray<View.Input<Msg>>
}

export interface LensDefinition<Msg> {
  readonly id: LensId
  readonly label: string
  readonly summary: string
  readonly sections: ReadonlyArray<LensSectionSpec>
  readonly buildHeader: (bundle: ArticleDataBundle) => LensHeaderPayload<Msg>
}
