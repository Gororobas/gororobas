import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import {
  ClaimContext,
  type ClaimProvenance,
  type ExternalProvenance,
  type ProfileRecord,
  type ValueSource,
  ValueSource as ValueSourceUnion,
} from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { DateTime, HashMap, Option } from "effect"

import { appCard } from "./app-card.js"
import { appText } from "./app-text.js"
import { profileAvatar } from "./profile-avatar.js"
import { providerBadge } from "./provider-badge.js"
import { borderWidth, radius, space, toneColors } from "./theme/index.js"

const metaRowStyle = Style.make({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[2],
  flexWrap: "wrap",
})

const valueWrapStyle = Style.make({
  marginBlockStart: space[2],
})

const noteBoxStyle = Style.make({
  marginBlockStart: space[2],
  padding: space[2],
  borderRadius: radius.sm,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.border,
  backgroundColor: toneColors.background,
})

const externalLinkStyle = Style.make({
  color: toneColors.link,
  textDecoration: "underline",
})

const formatClaimContext: (context: ClaimContext) => string = ClaimContext.match({
  PLACE_ARTICLE: ({ placeArticleId }) => `Local: ${placeArticleId}`,
  TEXT: ({ text }) => text,
})

export interface ClaimReportCardConfig {
  readonly source: ValueSource
  readonly profilesById: HashMap.HashMap<string, ProfileRecord>
  readonly valueSummary: string
  readonly subtitle?: Option.Option<string>
}

const renderUserClaimReport = <Msg>(
  h: Html.H<Msg>,
  params: {
    readonly provenance: ClaimProvenance
    readonly profilesById: HashMap.HashMap<string, ProfileRecord>
    readonly valueSummary: string
    readonly subtitle: Option.Option<string>
  },
): View.Input<Msg> => {
  const { provenance } = params

  const profileOpt = Option.flatMap(provenance.profileId, (id) =>
    HashMap.get(params.profilesById, id),
  )

  return appCard(h, {
    kind: "compact",
    children: [
      h.div.pipe(css(metaRowStyle)).children(
        Option.match(profileOpt, {
          onSome: (profile) => profileAvatar(h, { profile }),
          onNone: () =>
            appText(h, {
              element: "span",
              appearance: "footnote",
              isMuted: true,
              weight: "medium",
              children: ["Acervo importado (Gel)"],
            }),
        }),
        appText(h, {
          element: "time",
          appearance: "caption",
          isMuted: true,
          dateTime: DateTime.formatIso(provenance.claimedAt),
          children: [DateTime.formatIsoDate(provenance.claimedAt)],
        }),
      ),
      h.div.pipe(css(valueWrapStyle)).children(
        appText(h, {
          element: "p",
          appearance: "regular",
          weight: "semibold",
          children: [params.valueSummary],
        }),
        Option.isSome(params.subtitle)
          ? appText(h, {
              element: "p",
              appearance: "footnote",
              isMuted: true,
              children: [params.subtitle.value],
            })
          : undefined,
      ),
      Option.isSome(provenance.note) || Option.isSome(provenance.context)
        ? h.div.pipe(css(noteBoxStyle)).children(
            Option.isSome(provenance.context)
              ? appText(h, {
                  element: "p",
                  appearance: "caption",
                  isMuted: true,
                  children: [`Contexto: ${formatClaimContext(provenance.context.value)}`],
                })
              : undefined,
            Option.isSome(provenance.note)
              ? appText(h, {
                  element: "p",
                  appearance: "footnote",
                  children: [provenance.note.value],
                })
              : undefined,
          )
        : undefined,
    ],
  })
}

const renderExternalReport = <Msg>(
  h: Html.H<Msg>,
  params: {
    readonly provenance: ExternalProvenance
    readonly valueSummary: string
  },
): View.Input<Msg> =>
  appCard(h, {
    kind: "compact",
    children: [
      h.div.pipe(css(metaRowStyle)).children(
        providerBadge(h, { provider: params.provenance.provider }),
        appText(h, {
          element: "time",
          appearance: "caption",
          isMuted: true,
          dateTime: DateTime.formatIso(params.provenance.observedAt),
          children: [`Observado em ${DateTime.formatIsoDate(params.provenance.observedAt)}`],
        }),
      ),
      h.div.pipe(css(valueWrapStyle)).children(
        appText(h, {
          element: "p",
          appearance: "regular",
          weight: "semibold",
          children: [params.valueSummary],
        }),
        h.a
          .pipe(css(externalLinkStyle))
          .attr("href", params.provenance.sourceUrl)
          .attr("target", "_blank")
          .attr("rel", "noreferrer")
          .children(
            appText(h, {
              element: "span",
              appearance: "caption",
              children: ["Abrir registro na fonte externa ↗"],
            }),
          ),
      ),
    ],
  })

export const claimReportCard = <Msg>(
  h: Html.H<Msg>,
  config: ClaimReportCardConfig,
): View.Input<Msg> =>
  ValueSourceUnion.guards.CLAIM(config.source)
    ? renderUserClaimReport(h, {
        provenance: config.source.provenance,
        profilesById: config.profilesById,
        valueSummary: config.valueSummary,
        subtitle: config.subtitle ?? Option.none(),
      })
    : renderExternalReport(h, {
        provenance: config.source.provenance,
        valueSummary: config.valueSummary,
      })
