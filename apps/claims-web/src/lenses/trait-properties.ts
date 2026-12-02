import {
  ClaimData,
  extractCompanionPlantIds,
  extractDaysToHarvest,
  extractPruningResponses,
  extractRangeProperty,
} from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, Option } from "effect"

import {
  appButton,
  appText,
  chipView,
  overviewClaim,
  responseDistribution,
  space,
} from "../ui/index.js"
import { formatNumericRangeText, formatTraitLabel } from "./labels.js"
import {
  buildDistributionBuckets,
  countTotalSources,
  defineDiscreteTraitProperty,
  defineSyncProperty,
  emptyOverviewPayload,
  flattenReportCards,
  sortSourcedDescending,
} from "./properties/shared.js"
import type { PropertyDefinition } from "./types.js"

const chipsWrapStyle = Style.make({
  display: "flex",
  flexWrap: "wrap",
  gap: space[2],
})

const stackStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[3],
})

const defineRangeTraitProperty = <Msg>(config: {
  readonly id: string
  readonly title: string
  readonly claimType: "HEIGHT_CM" | "CROWN_DIAMETER_CM" | "TEMPERATURE_C"
  readonly unit: string
  readonly scale?: number
}): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: config.id,
    title: config.title,
    project: (bundle) => {
      const ranges = sortSourcedDescending(
        extractRangeProperty({
          claims: bundle.claims,
          observations: bundle.observations,
          claimTag: config.claimType,
        }),
      )

      return EffectArray.match(ranges, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: config.id,
            title: config.title,
            quickAddClaimType: config.claimType,
          }),
        onNonEmpty: (items) => {
          const sourceCount = countTotalSources(items)

          const formatted = EffectArray.map(items, (item) => ({
            text: formatNumericRangeText({
              minimum: item.value.minimum,
              maximum: item.value.maximum,
              unit: config.unit,
              scale: config.scale ?? 1,
            }),
            sources: item.sources,
          }))

          const top = Option.getOrElse(EffectArray.head(formatted), () => ({
            text: "—",
            sources: [],
          }))

          return {
            id: config.id,
            title: config.title,
            sourceCount,
            hasMultiplePerspectives: items.length > 1,
            summaryText: top.text,
            quickAddClaimType: Option.some(config.claimType),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: config.title,
                sourceCount,
                hasMultiplePerspectives: items.length > 1,
                body: [
                  appText(h, {
                    element: "p",
                    appearance: "regular",
                    weight: "semibold",
                    children: [top.text],
                  }),
                ],
                onInspect,
              }),
            renderSheet: (h, onQuickAdd) =>
              h.div.pipe(css(stackStyle)).children(
                appButton(h, {
                  mode: "outline",
                  size: "sm",
                  onClick: () => onQuickAdd(config.claimType),
                  children: [`+ Informar ${config.title}`],
                }),
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(formatted, (row) => ({
                    valueSummary: row.text,
                    sources: row.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })

const definePruningResponseProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "pruning-response",
    title: "Resposta à poda",
    project: (bundle) => {
      const responses = extractPruningResponses(bundle.claims, bundle.observations)

      return EffectArray.match(responses, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "pruning-response",
            title: "Resposta à poda",
            quickAddClaimType: "PRUNING_RESPONSE",
          }),
        onNonEmpty: (items) => {
          const ordered = sortSourcedDescending(
            EffectArray.map(items, (item) => ({ value: item, sources: item.sources })),
          )

          const sourceCount = countTotalSources(ordered)

          const formatted = EffectArray.map(ordered, (entry) => ({
            label: formatTraitLabel(entry.value.response),
            seasonNote: entry.value.seasonNote,
            sources: entry.sources,
          }))

          const top = Option.getOrElse(EffectArray.head(formatted), () => ({
            label: "Resposta à poda",
            seasonNote: Option.none<string>(),
            sources: [],
          }))

          const buckets = buildDistributionBuckets(
            EffectArray.map(formatted, (f) => ({ label: f.label, count: f.sources.length })),
          )

          return {
            id: "pruning-response",
            title: "Resposta à poda",
            sourceCount,
            hasMultiplePerspectives: items.length > 1,
            summaryText: top.label,
            quickAddClaimType: Option.some("PRUNING_RESPONSE" as const),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: "Resposta à poda",
                sourceCount,
                hasMultiplePerspectives: items.length > 1,
                body: [
                  h.div.pipe(css(chipsWrapStyle)).children(
                    ...EffectArray.map(formatted, (entry, index) =>
                      chipView(h, {
                        label: `${entry.label} (${entry.sources.length})`,
                        appearance: index === 0 ? "accent" : "subtle",
                      }),
                    ),
                  ),
                ],
                onInspect,
              }),
            renderSheet: (h, onQuickAdd) =>
              h.div.pipe(css(stackStyle)).children(
                responseDistribution(h, { buckets }),
                appButton(h, {
                  mode: "outline",
                  size: "sm",
                  onClick: () => onQuickAdd("PRUNING_RESPONSE"),
                  children: ["+ Registrar resposta à poda"],
                }),
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(formatted, (row) => ({
                    valueSummary: row.label,
                    subtitle: Option.map(row.seasonNote, (note) => `Época/Manejo: ${note}`),
                    sources: row.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })

const defineDaysToHarvestProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "days-to-harvest",
    title: "Tempo até colheita",
    project: (bundle) => {
      const ranges = sortSourcedDescending(extractDaysToHarvest(bundle.claims, bundle.observations))

      return EffectArray.match(ranges, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "days-to-harvest",
            title: "Tempo até colheita",
            quickAddClaimType: "DAYS_TO_HARVEST",
          }),
        onNonEmpty: (items) => {
          const sourceCount = countTotalSources(items)

          const formatted = EffectArray.map(items, (item) => ({
            text: formatNumericRangeText({
              minimum: item.value.minimum,
              maximum: item.value.maximum,
              unit: "dias",
            }),
            sources: item.sources,
          }))

          const top = Option.getOrElse(EffectArray.head(formatted), () => ({
            text: "—",
            sources: [],
          }))

          return {
            id: "days-to-harvest",
            title: "Tempo até colheita",
            sourceCount,
            hasMultiplePerspectives: items.length > 1,
            summaryText: top.text,
            quickAddClaimType: Option.some("DAYS_TO_HARVEST" as const),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: "Tempo até colheita",
                sourceCount,
                hasMultiplePerspectives: items.length > 1,
                body: [
                  appText(h, {
                    element: "p",
                    appearance: "regular",
                    weight: "semibold",
                    children: [top.text],
                  }),
                ],
                onInspect,
              }),
            renderSheet: (h, onQuickAdd) =>
              h.div.pipe(css(stackStyle)).children(
                appButton(h, {
                  mode: "outline",
                  size: "sm",
                  onClick: () => onQuickAdd("DAYS_TO_HARVEST"),
                  children: ["+ Informar ciclo de colheita"],
                }),
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(formatted, (row) => ({
                    valueSummary: row.text,
                    sources: row.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })

const defineCompanionPlantsProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "companion-plants",
    title: "Plantas companheiras",
    project: (bundle) => {
      const companions = sortSourcedDescending(extractCompanionPlantIds(bundle.claims))

      return EffectArray.match(companions, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "companion-plants",
            title: "Plantas companheiras",
            quickAddClaimType: "COMPANION_PLANT",
          }),
        onNonEmpty: (items) => {
          const sourceCount = countTotalSources(items)

          return {
            id: "companion-plants",
            title: "Plantas companheiras",
            sourceCount,
            hasMultiplePerspectives: false,
            summaryText: `${items.length} associações`,
            quickAddClaimType: Option.some("COMPANION_PLANT" as const),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: "Consórcios & Companheiras",
                sourceCount,
                body: [
                  appText(h, {
                    element: "p",
                    appearance: "regular",
                    children: [`${items.length} espécies companheiras registradas`],
                  }),
                ],
                onInspect,
              }),
            renderSheet: (h) =>
              h.div.pipe(css(stackStyle)).children(
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(items, (item) => ({
                    valueSummary: `Artigo #${item.value}`,
                    sources: item.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })

export const buildTraitProperties = <Msg>(): ReadonlyArray<PropertyDefinition<Msg>> => [
  defineDiscreteTraitProperty<Msg>({
    id: "agroforestry-stratum",
    title: "Estrato agroflorestal",
    claimType: "STRATUM",
    fromClaim: (claim) =>
      ClaimData.guards.STRATUM(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: (payload) => payload.strata,
    formatValue: formatTraitLabel,
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "successional-group",
    title: "Grupo sucessional",
    claimType: "SUCCESSIONAL_GROUP",
    fromClaim: (claim) =>
      ClaimData.guards.SUCCESSIONAL_GROUP(claim.data)
        ? Option.some(claim.data.value)
        : Option.none(),
    fromSyntropedia: (payload) => EffectArray.fromOption(payload.successionalGroup),
    formatValue: formatTraitLabel,
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "plant-lifecycle",
    title: "Ciclo de vida",
    claimType: "LIFECYCLE",
    fromClaim: (claim) =>
      ClaimData.guards.LIFECYCLE(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: () => [],
    formatValue: formatTraitLabel,
  }),
  definePruningResponseProperty<Msg>(),
  defineCompanionPlantsProperty<Msg>(),
  defineDiscreteTraitProperty<Msg>({
    id: "growth-form",
    title: "Forma de crescimento",
    claimType: "GROWTH_FORM",
    fromClaim: (claim) =>
      ClaimData.guards.GROWTH_FORM(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: (payload) => EffectArray.fromOption(payload.growthForm),
    formatValue: formatTraitLabel,
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "growth-rate",
    title: "Taxa de crescimento",
    claimType: "GROWTH_RATE",
    fromClaim: (claim) =>
      ClaimData.guards.GROWTH_RATE(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: (payload) => EffectArray.fromOption(payload.growthRate),
    formatValue: formatTraitLabel,
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "leaf-persistence",
    title: "Persistência foliar",
    claimType: "LEAF_PERSISTENCE",
    fromClaim: (claim) =>
      ClaimData.guards.LEAF_PERSISTENCE(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: (payload) => EffectArray.fromOption(payload.leafPersistence),
    formatValue: formatTraitLabel,
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "crown-form",
    title: "Formato de copa",
    claimType: "CROWN_FORM",
    fromClaim: (claim) =>
      ClaimData.guards.CROWN_FORM(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: (payload) => EffectArray.fromOption(payload.crownForm),
    formatValue: formatTraitLabel,
  }),
  defineRangeTraitProperty<Msg>({
    id: "crown-diameter",
    title: "Diâmetro de copa",
    claimType: "CROWN_DIAMETER_CM",
    unit: "m",
    scale: 0.01,
  }),
  defineRangeTraitProperty<Msg>({
    id: "mature-height",
    title: "Altura na maturidade",
    claimType: "HEIGHT_CM",
    unit: "m",
    scale: 0.01,
  }),
  defineRangeTraitProperty<Msg>({
    id: "temperature-range",
    title: "Faixa térmica",
    claimType: "TEMPERATURE_C",
    unit: "°C",
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "climate-zones",
    title: "Zonas climáticas",
    claimType: "PLANT_USAGE",
    fromClaim: () => Option.none(),
    fromSyntropedia: (payload) => payload.climateZones,
    formatValue: formatTraitLabel,
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "planting-methods",
    title: "Métodos de plantio",
    claimType: "PLANTING_METHOD",
    fromClaim: (claim) =>
      ClaimData.guards.PLANTING_METHOD(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: (payload) => payload.plantingMethods,
    formatValue: formatTraitLabel,
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "seed-storage-behavior",
    title: "Comportamento de sementes",
    claimType: "SEED_STORAGE_BEHAVIOR",
    fromClaim: (claim) =>
      ClaimData.guards.SEED_STORAGE_BEHAVIOR(claim.data)
        ? Option.some(claim.data.value)
        : Option.none(),
    fromSyntropedia: (payload) => EffectArray.fromOption(payload.seedStorageBehavior),
    formatValue: formatTraitLabel,
  }),
  defineDiscreteTraitProperty<Msg>({
    id: "edible-parts",
    title: "Partes comestíveis",
    claimType: "EDIBLE_PART",
    fromClaim: (claim) =>
      ClaimData.guards.EDIBLE_PART(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: (payload) => payload.edibleParts,
    formatValue: formatTraitLabel,
  }),
  defineDaysToHarvestProperty<Msg>(),
  defineDiscreteTraitProperty<Msg>({
    id: "culinary-system-usages",
    title: "Usos culinários e agroecológicos",
    claimType: "PLANT_USAGE",
    fromClaim: (claim) =>
      ClaimData.guards.PLANT_USAGE(claim.data) ? Option.some(claim.data.value) : Option.none(),
    fromSyntropedia: (payload) => payload.usages,
    formatValue: formatTraitLabel,
  }),
]
