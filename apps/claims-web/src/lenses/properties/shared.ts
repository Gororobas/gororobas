import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import {
  type ClaimAdded,
  type ClaimType,
  type ExternalDataObserved,
  ObservedProviderData,
  type ProfileRecord,
  type SourcedValue,
  type SyntropediaObservedData,
  ValueSource,
  observationSuccessData,
} from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, Effect, HashMap, Option, Order, Result } from "effect"

import type { ArticleDataBundle } from "../../services/jazz-session-service.js"
import {
  type DistributionBucket,
  appButton,
  appText,
  chipView,
  claimReportCard,
  overviewClaim,
  responseDistribution,
  space,
} from "../../ui/index.js"
import type { PropertyDefinition, PropertyRenderPayload } from "../types.js"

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

export const emptyOverviewPayload = <Msg>(params: {
  readonly id: string
  readonly title: string
  readonly quickAddClaimType?: ClaimType
}): PropertyRenderPayload<Msg> => {
  const quickAddOption = Option.fromNullishOr(params.quickAddClaimType)

  return {
    id: params.id,
    title: params.title,
    sourceCount: 0,
    hasMultiplePerspectives: false,
    summaryText: "Sem registros ainda",
    quickAddClaimType: quickAddOption,
    renderOverview: (h, onInspect) =>
      overviewClaim(h, {
        label: params.title,
        sourceCount: 0,
        hasMultiplePerspectives: false,
        body: [
          appText(h, {
            element: "p",
            appearance: "footnote",
            isMuted: true,
            children: ["Nenhum relato ou dado externo ainda — clique para contribuir."],
          }),
        ],
        onInspect,
      }),
    renderSheet: (h, onQuickAdd) =>
      h.div.pipe(css(stackStyle)).children(
        appText(h, {
          element: "p",
          appearance: "regular",
          isMuted: true,
          children: [`Ainda não há afirmações registradas para ${params.title}.`],
        }),
        Option.match(quickAddOption, {
          onNone: () => undefined,
          onSome: (claimType) =>
            appButton(h, {
              mode: "solid",
              size: "md",
              onClick: () => onQuickAdd(claimType),
              children: [`Adicionar primeiro relato de ${params.title}`],
            }),
        }),
      ),
  }
}

export const countTotalSources = <Val>(items: ReadonlyArray<SourcedValue<Val>>): number =>
  EffectArray.reduce(items, 0, (acc, item) => acc + item.sources.length)

export const flattenReportCards = <Msg>(params: {
  readonly h: Html.H<Msg>
  readonly profilesById: HashMap.HashMap<string, ProfileRecord>
  readonly rows: ReadonlyArray<{
    readonly valueSummary: string
    readonly subtitle?: Option.Option<string>
    readonly sources: ReadonlyArray<ValueSource>
  }>
}): ReadonlyArray<View.Input<Msg>> =>
  EffectArray.flatMap(params.rows, (row) =>
    EffectArray.map(row.sources, (source) =>
      claimReportCard(params.h, {
        source,
        profilesById: params.profilesById,
        valueSummary: row.valueSummary,
        subtitle: row.subtitle ?? Option.none(),
      }),
    ),
  )

export const buildDistributionBuckets = (
  items: ReadonlyArray<{ readonly label: string; readonly count: number }>,
): ReadonlyArray<DistributionBucket> => {
  const total = EffectArray.reduce(items, 0, (acc, item) => acc + item.count)

  if (total === 0) {
    return []
  }

  return EffectArray.map(items, (item) => ({
    label: item.label,
    count: item.count,
    percentage: (item.count / total) * 100,
  }))
}

export const sortSourcedDescending = <Val>(
  entries: ReadonlyArray<SourcedValue<Val>>,
): ReadonlyArray<SourcedValue<Val>> =>
  EffectArray.sort(
    entries,
    Order.flip(Order.mapInput(Order.Number, (entry: SourcedValue<Val>) => entry.sources.length)),
  )

const mergeDiscreteSources = (
  claims: ReadonlyArray<{ readonly claim: ClaimAdded; readonly rawCode: string }>,
  observations: ReadonlyArray<{
    readonly observation: ExternalDataObserved
    readonly payload: SyntropediaObservedData
    readonly codes: ReadonlyArray<string>
  }>,
): ReadonlyArray<SourcedValue<string>> => {
  const afterClaims = EffectArray.reduce(
    claims,
    HashMap.empty<string, SourcedValue<string>>(),
    (map, item) => {
      const source = ValueSource.cases.CLAIM.make({
        provenance: {
          profileId: item.claim.authorProfileId,
          claimId: item.claim.claimId,
          claimedAt: item.claim.claimedAt,
          note: item.claim.note,
          context: item.claim.context,
        },
      })

      return Option.match(HashMap.get(map, item.rawCode), {
        onNone: () =>
          HashMap.set(map, item.rawCode, {
            value: item.rawCode,
            sources: [source],
          }),
        onSome: (existing) =>
          HashMap.set(map, item.rawCode, {
            value: existing.value,
            sources: [...existing.sources, source],
          }),
      })
    },
  )

  const afterExternal = EffectArray.reduce(observations, afterClaims, (map, ext) => {
    const source = ValueSource.cases.EXTERNAL.make({
      provenance: {
        observationId: ext.observation.observationId,
        provider: ext.observation.provider,
        observedAt: ext.observation.observedAt,
        sourceUrl: ext.payload.sourceUrl,
      },
    })

    return EffectArray.reduce(ext.codes, map, (inner, code) =>
      Option.match(HashMap.get(inner, code), {
        onNone: () => HashMap.set(inner, code, { value: code, sources: [source] }),
        onSome: (existing) =>
          HashMap.set(inner, code, {
            value: existing.value,
            sources: [...existing.sources, source],
          }),
      }),
    )
  })

  return sortSourcedDescending(EffectArray.fromIterable(HashMap.values(afterExternal)))
}

export const defineSyncProperty = <Msg>(config: {
  readonly id: string
  readonly title: string
  readonly project: (bundle: ArticleDataBundle) => PropertyRenderPayload<Msg>
}): PropertyDefinition<Msg> => ({
  id: config.id,
  title: config.title,
  project: config.project,
  evaluate: (bundle) => Effect.sync(() => config.project(bundle)),
})

export const defineDiscreteTraitProperty = <Msg>(config: {
  readonly id: string
  readonly title: string
  readonly claimType: ClaimType
  readonly fromClaim: (claim: ClaimAdded) => Option.Option<string>
  readonly fromSyntropedia: (payload: SyntropediaObservedData) => ReadonlyArray<string>
  readonly formatValue: (code: string) => string
}): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: config.id,
    title: config.title,
    project: (bundle: ArticleDataBundle) => {
      const matchedClaims = EffectArray.filterMap(bundle.claims, (claim) =>
        Option.match(config.fromClaim(claim), {
          onNone: () => Result.failVoid,
          onSome: (rawCode) => Result.succeed({ claim, rawCode }),
        }),
      )

      const matchedSyntropedia = EffectArray.filterMap(bundle.observations, (observation) =>
        Option.match(observationSuccessData(observation), {
          onNone: () => Result.failVoid,
          onSome: (data) => {
            if (!ObservedProviderData.guards.SYNTROPEDIA(data)) {
              return Result.failVoid
            }

            const codes = config.fromSyntropedia(data.payload)

            return EffectArray.isReadonlyArrayEmpty(codes)
              ? Result.failVoid
              : Result.succeed({ observation, payload: data.payload, codes })
          },
        }),
      )

      const merged = mergeDiscreteSources(matchedClaims, matchedSyntropedia)

      return EffectArray.match(merged, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: config.id,
            title: config.title,
            quickAddClaimType: config.claimType,
          }),
        onNonEmpty: (items) => {
          const sourceCount = countTotalSources(items)

          const formatted = EffectArray.map(items, (item) => ({
            label: config.formatValue(item.value),
            sources: item.sources,
          }))

          const summaryText = EffectArray.map(formatted, (f) => f.label).join(" · ")

          const buckets = buildDistributionBuckets(
            EffectArray.map(formatted, (f) => ({ label: f.label, count: f.sources.length })),
          )

          return {
            id: config.id,
            title: config.title,
            sourceCount,
            hasMultiplePerspectives: items.length > 1,
            summaryText,
            quickAddClaimType: Option.some(config.claimType),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: config.title,
                sourceCount,
                hasMultiplePerspectives: items.length > 1,
                body: [
                  h.div.pipe(css(chipsWrapStyle)).children(
                    ...EffectArray.map(formatted, (entry, index) =>
                      chipView(h, {
                        label:
                          items.length > 1
                            ? `${entry.label} (${entry.sources.length})`
                            : entry.label,
                        appearance: index === 0 ? "tag" : "subtle",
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
                  onClick: () => onQuickAdd(config.claimType),
                  children: [`+ Adicionar relato de ${config.title}`],
                }),
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(formatted, (entry) => ({
                    valueSummary: entry.label,
                    sources: entry.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })
