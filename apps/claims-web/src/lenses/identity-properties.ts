import {
  type ClaimAdded,
  ClaimData,
  extractCultivarParentIds,
  extractExternalLinks,
  extractLocalizedNames,
  extractOriginDescriptions,
  extractPhotos,
  extractScientificNames,
  extractTaxonomy,
  projectArticleText,
} from "@gororobas/claims-domain"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, DateTime, HashMap, Option } from "effect"

import {
  appButton,
  appCard,
  appText,
  chipView,
  claimReportCard,
  overviewClaim,
  profileAvatar,
  providerBadge,
  radius,
  space,
  toneColors,
} from "../ui/index.js"
import {
  countTotalSources,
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

const photoStripStyle = Style.make({
  display: "flex",
  flexWrap: "wrap",
  gap: space[2],
})

const thumbStyle = Style.make({
  inlineSize: space[12],
  blockSize: space[12],
  objectFit: "cover",
  borderRadius: radius.md,
})

const fullImageStyle = Style.make({
  inlineSize: "100%",
  maxBlockSize: space[12],
  objectFit: "cover",
  borderRadius: radius.md,
})

const externalLinkStyle = Style.make({
  color: toneColors.link,
  textDecoration: "underline",
})

const defineCommonNamesProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "common-names",
    title: "Nomes comuns",
    project: (bundle) => {
      const names = extractLocalizedNames({
        claims: bundle.claims,
        observations: bundle.observations,
        preferredLanguage: "pt",
      })

      return EffectArray.match(names, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "common-names",
            title: "Nomes comuns",
            quickAddClaimType: "NAME",
          }),
        onNonEmpty: (entries) => {
          const sourceCount = countTotalSources(
            EffectArray.map(entries, (entry) => ({ value: entry.name, sources: entry.sources })),
          )

          const preview = EffectArray.take(entries, 6)

          const summaryText = EffectArray.map(preview, (entry) => entry.name).join(", ")

          return {
            id: "common-names",
            title: "Nomes comuns",
            sourceCount,
            hasMultiplePerspectives: entries.length > 1,
            summaryText,
            quickAddClaimType: Option.some("NAME" as const),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: "Nomes comuns",
                sourceCount,
                hasMultiplePerspectives: entries.length > 1,
                body: [
                  h.div.pipe(css(chipsWrapStyle)).children(
                    ...EffectArray.map(preview, (entry, index) =>
                      chipView(h, {
                        label: `${entry.name} (${entry.language.toUpperCase()})`,
                        appearance: index === 0 ? "tag" : "subtle",
                      }),
                    ),
                  ),
                ],
                onInspect,
              }),
            renderSheet: (h, onQuickAdd) =>
              h.div.pipe(css(stackStyle)).children(
                appButton(h, {
                  mode: "outline",
                  size: "sm",
                  onClick: () => onQuickAdd("NAME"),
                  children: ["+ Adicionar nome popular"],
                }),
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(entries, (entry) => ({
                    valueSummary: `${entry.name} (${entry.language.toUpperCase()})`,
                    subtitle: Option.map(entry.gender, (gender) => `Gênero: ${gender}`),
                    sources: entry.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })

const defineScientificNamesProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "scientific-names",
    title: "Nome científico",
    project: (bundle) => {
      const names = sortSourcedDescending(
        extractScientificNames(bundle.claims, bundle.observations),
      )

      return EffectArray.match(names, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "scientific-names",
            title: "Nome científico",
            quickAddClaimType: "SCIENTIFIC_NAME",
          }),
        onNonEmpty: (entries) => {
          const sourceCount = countTotalSources(entries)

          const accepted = EffectArray.headNonEmpty(entries)

          return {
            id: "scientific-names",
            title: "Nome científico",
            sourceCount,
            hasMultiplePerspectives: entries.length > 1,
            summaryText: accepted.value,
            quickAddClaimType: Option.some("SCIENTIFIC_NAME" as const),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: "Nome científico",
                sourceCount,
                hasMultiplePerspectives: entries.length > 1,
                body: [
                  appText(h, {
                    element: "p",
                    appearance: "large",
                    italic: true,
                    weight: "semibold",
                    children: [accepted.value],
                  }),
                ],
                onInspect,
              }),
            renderSheet: (h, onQuickAdd) =>
              h.div.pipe(css(stackStyle)).children(
                appButton(h, {
                  mode: "outline",
                  size: "sm",
                  onClick: () => onQuickAdd("SCIENTIFIC_NAME"),
                  children: ["+ Propor binômio científico"],
                }),
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(entries, (entry) => ({
                    valueSummary: entry.value,
                    sources: entry.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })

const collectAuthorHistory = (claims: ReadonlyArray<ClaimAdded>) =>
  EffectArray.filter(claims, (claim) => ClaimData.guards.ARTICLE_TEXT(claim.data))

const defineArticleSummaryProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "article-summary-text",
    title: "Sobre a planta (Texto colaborativo Loro CRDT)",
    project: (bundle) => {
      const ptText = projectArticleText(bundle.claims, "pt")

      const fallbackEn = projectArticleText(bundle.claims, "en")

      const fallbackEs = projectArticleText(bundle.claims, "es")

      const activeProjection = Option.orElse(ptText, () =>
        Option.orElse(fallbackEn, () => fallbackEs),
      )

      const textClaims = collectAuthorHistory(bundle.claims)

      return Option.match(activeProjection, {
        onNone: () =>
          emptyOverviewPayload<Msg>({
            id: "article-summary-text",
            title: "Sobre a planta",
            quickAddClaimType: "ARTICLE_TEXT",
          }),
        onSome: (projection) => {
          const summaryPreview =
            projection.plainText.length > 260
              ? `${projection.plainText.slice(0, 257)}…`
              : projection.plainText

          return {
            id: "article-summary-text",
            title: "Sobre a planta",
            sourceCount: projection.claimCount,
            hasMultiplePerspectives: false,
            summaryText: summaryPreview,
            quickAddClaimType: Option.some("ARTICLE_TEXT" as const),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: `Sobre (${projection.language.toUpperCase()})`,
                sourceCount: projection.claimCount,
                hasMultiplePerspectives: false,
                body: [
                  appText(h, {
                    element: "p",
                    appearance: "regular",
                    lineHeight: "relaxed",
                    children: [summaryPreview],
                  }),
                ],
                onInspect,
              }),
            renderSheet: (h, onQuickAdd) =>
              h.div.pipe(css(stackStyle)).children(
                appCard(h, {
                  kind: "card",
                  children: [
                    appText(h, {
                      element: "p",
                      appearance: "regular",
                      lineHeight: "relaxed",
                      children: [projection.plainText],
                    }),
                  ],
                }),
                appButton(h, {
                  mode: "solid",
                  size: "sm",
                  onClick: () => onQuickAdd("ARTICLE_TEXT"),
                  children: ["Editar texto colaborativo (Loro delta)"],
                }),
                appText(h, {
                  element: "h3",
                  appearance: "footnote",
                  weight: "semibold",
                  children: [`Histórico de edições CRDT (${textClaims.length})`],
                }),
                ...EffectArray.map(textClaims, (claim) => {
                  const profileOpt = Option.flatMap(claim.authorProfileId, (id) =>
                    HashMap.get(bundle.profilesById, id),
                  )

                  return appCard(h, {
                    kind: "compact",
                    children: [
                      Option.match(profileOpt, {
                        onSome: (profile) => profileAvatar(h, { profile }),
                        onNone: () =>
                          appText(h, {
                            element: "span",
                            appearance: "footnote",
                            isMuted: true,
                            children: ["Acervo importado (Gel)"],
                          }),
                      }),
                      appText(h, {
                        element: "time",
                        appearance: "caption",
                        isMuted: true,
                        dateTime: DateTime.formatIso(claim.claimedAt),
                        children: [
                          `Atualização incremental em ${DateTime.formatIsoDate(claim.claimedAt)}`,
                        ],
                      }),
                    ],
                  })
                }),
              ),
          }
        },
      })
    },
  })

const defineOriginProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "origin",
    title: "Origem & Distribuição",
    project: (bundle) => {
      const origins = sortSourcedDescending(
        extractOriginDescriptions({
          claims: bundle.claims,
          observations: bundle.observations,
          language: "pt",
        }),
      )

      return EffectArray.match(origins, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "origin",
            title: "Origem & Distribuição",
            quickAddClaimType: "ORIGIN_TEXT",
          }),
        onNonEmpty: (entries) => {
          const sourceCount = countTotalSources(entries)

          const top = EffectArray.headNonEmpty(entries)

          return {
            id: "origin",
            title: "Origem & Distribuição",
            sourceCount,
            hasMultiplePerspectives: entries.length > 1,
            summaryText: top.value,
            quickAddClaimType: Option.some("ORIGIN_TEXT" as const),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: "Origem",
                sourceCount,
                hasMultiplePerspectives: entries.length > 1,
                body: [
                  appText(h, {
                    element: "p",
                    appearance: "regular",
                    children: [top.value],
                  }),
                ],
                onInspect,
              }),
            renderSheet: (h, onQuickAdd) =>
              h.div.pipe(css(stackStyle)).children(
                appButton(h, {
                  mode: "outline",
                  size: "sm",
                  onClick: () => onQuickAdd("ORIGIN_TEXT"),
                  children: ["+ Adicionar relato de origem"],
                }),
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(entries, (entry) => ({
                    valueSummary: entry.value,
                    sources: entry.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })

const defineTaxonomyProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "taxonomy-hierarchy",
    title: "Taxonomia completa",
    project: (bundle) => {
      const taxonomy = extractTaxonomy(bundle.observations)

      if (
        EffectArray.isReadonlyArrayEmpty(taxonomy.classification) &&
        Option.isNone(taxonomy.family)
      ) {
        return emptyOverviewPayload<Msg>({
          id: "taxonomy-hierarchy",
          title: "Taxonomia completa",
        })
      }

      const nodesText = EffectArray.match(taxonomy.classification, {
        onEmpty: () => Option.getOrElse(taxonomy.family, () => "Sem árvore taxonômica"),
        onNonEmpty: (nodes) =>
          EffectArray.map(nodes, (node) => `${node.scientificName} (${node.taxonRank})`).join(
            " › ",
          ),
      })

      return {
        id: "taxonomy-hierarchy",
        title: "Taxonomia completa",
        sourceCount: taxonomy.sources.length,
        hasMultiplePerspectives: false,
        summaryText: nodesText,
        quickAddClaimType: Option.none(),
        renderOverview: (h, onInspect) =>
          overviewClaim(h, {
            label: "Classificação taxonômica",
            sourceCount: taxonomy.sources.length,
            hasMultiplePerspectives: false,
            body: [
              appText(h, {
                element: "p",
                appearance: "footnote",
                children: [nodesText],
              }),
            ],
            onInspect,
          }),
        renderSheet: (h) =>
          h.div.pipe(css(stackStyle)).children(
            ...EffectArray.map(taxonomy.classification, (node) =>
              appCard(h, {
                kind: "compact",
                children: [
                  appText(h, {
                    element: "span",
                    appearance: "caption",
                    isMuted: true,
                    children: [node.taxonRank.toUpperCase()],
                  }),
                  appText(h, {
                    element: "p",
                    appearance: "regular",
                    italic: true,
                    weight: "semibold",
                    children: [node.scientificName],
                  }),
                ],
              }),
            ),
            ...EffectArray.map(taxonomy.sources, (source) =>
              claimReportCard(h, {
                source,
                profilesById: bundle.profilesById,
                valueSummary: Option.getOrElse(
                  taxonomy.family,
                  () => "Classificação Catalogue of Life",
                ),
              }),
            ),
          ),
      }
    },
  })

const defineBotanicalFamilyProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "botanical-family",
    title: "Família botânica",
    project: (bundle) => {
      const taxonomy = extractTaxonomy(bundle.observations)

      const gbifFamily = EffectArray.findFirst(
        taxonomy.classification,
        (node) => node.taxonRank.toLowerCase() === "family",
      )

      const familyName = Option.orElse(taxonomy.family, () =>
        Option.map(gbifFamily, (node) => node.scientificName),
      )

      return Option.match(familyName, {
        onNone: () =>
          emptyOverviewPayload<Msg>({
            id: "botanical-family",
            title: "Família botânica",
          }),
        onSome: (family) => ({
          id: "botanical-family",
          title: "Família botânica",
          sourceCount: taxonomy.sources.length,
          hasMultiplePerspectives: false,
          summaryText: family,
          quickAddClaimType: Option.none(),
          renderOverview: (h, onInspect) =>
            overviewClaim(h, {
              label: "Família",
              sourceCount: taxonomy.sources.length,
              body: [chipView(h, { label: family, appearance: "accent" })],
              onInspect,
            }),
          renderSheet: (h) =>
            h.div.pipe(css(stackStyle)).children(
              ...EffectArray.map(taxonomy.sources, (source) =>
                claimReportCard(h, {
                  source,
                  profilesById: bundle.profilesById,
                  valueSummary: family,
                }),
              ),
            ),
        }),
      })
    },
  })

const defineCultivarParentageProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "cultivar-parentage",
    title: "Espécie / Variedade de origem",
    project: (bundle) => {
      const parents = extractCultivarParentIds(bundle.claims)

      return EffectArray.match(parents, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "cultivar-parentage",
            title: "Variedade de",
            quickAddClaimType: "CULTIVAR_OF",
          }),
        onNonEmpty: (entries) => {
          const sourceCount = countTotalSources(entries)

          const first = EffectArray.headNonEmpty(entries)

          return {
            id: "cultivar-parentage",
            title: "Variedade de",
            sourceCount,
            hasMultiplePerspectives: entries.length > 1,
            summaryText: first.value,
            quickAddClaimType: Option.some("CULTIVAR_OF" as const),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: "Cultivar / Parental",
                sourceCount,
                body: [
                  appText(h, {
                    element: "p",
                    appearance: "footnote",
                    children: [`Artigo parental: ${first.value}`],
                  }),
                ],
                onInspect,
              }),
            renderSheet: (h) =>
              h.div.pipe(css(stackStyle)).children(
                ...flattenReportCards({
                  h,
                  profilesById: bundle.profilesById,
                  rows: EffectArray.map(entries, (entry) => ({
                    valueSummary: entry.value,
                    sources: entry.sources,
                  })),
                }),
              ),
          }
        },
      })
    },
  })

const definePhotoGalleryProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "photo-gallery",
    title: "Fotos e vouchers visuais",
    project: (bundle) => {
      const photos = extractPhotos(bundle.claims, bundle.observations)

      return EffectArray.match(photos, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "photo-gallery",
            title: "Fotos",
          }),
        onNonEmpty: (items) => {
          const preview = EffectArray.take(items, 4)

          return {
            id: "photo-gallery",
            title: "Fotos",
            sourceCount: items.length,
            hasMultiplePerspectives: false,
            summaryText: `${items.length} imagens`,
            quickAddClaimType: Option.none(),
            renderOverview: (h, onInspect) =>
              overviewClaim(h, {
                label: "Galeria de fotos",
                sourceCount: items.length,
                body: [
                  h.div.pipe(css(photoStripStyle)).children(
                    ...EffectArray.map(preview, (photo, index) =>
                      h.img
                        .key(`photo-thumb:${index}:${photo.url}`)
                        .attr("src", photo.url)
                        .attr(
                          "alt",
                          Option.getOrElse(photo.caption, () => "Foto da planta"),
                        )
                        .attr("loading", "lazy")
                        .pipe(css(thumbStyle)),
                    ),
                  ),
                ],
                onInspect,
              }),
            renderSheet: (h) =>
              h.div.pipe(css(stackStyle)).children(
                ...EffectArray.map(items, (photo, index) =>
                  appCard(h, {
                    kind: "compact",
                    children: [
                      h.img
                        .key(`photo-full:${index}:${photo.url}`)
                        .attr("src", photo.url)
                        .attr(
                          "alt",
                          Option.getOrElse(photo.caption, () => "Foto da planta"),
                        )
                        .pipe(css(fullImageStyle)),
                      Option.isSome(photo.credit)
                        ? appText(h, {
                            element: "p",
                            appearance: "caption",
                            isMuted: true,
                            children: [`Crédito: ${photo.credit.value}`],
                          })
                        : undefined,
                    ],
                  }),
                ),
              ),
          }
        },
      })
    },
  })

const defineExternalLinksProperty = <Msg>(): PropertyDefinition<Msg> =>
  defineSyncProperty({
    id: "external-links-ids",
    title: "Identificadores & Fontes externas",
    project: (bundle) => {
      const links = extractExternalLinks(bundle.observations)

      return EffectArray.match(links, {
        onEmpty: () =>
          emptyOverviewPayload<Msg>({
            id: "external-links-ids",
            title: "Fontes externas",
            quickAddClaimType: "WIKIDATA_ID",
          }),
        onNonEmpty: (items) => ({
          id: "external-links-ids",
          title: "Fontes externas",
          sourceCount: items.length,
          hasMultiplePerspectives: false,
          summaryText: EffectArray.map(items, (item) => item.label).join(" · "),
          quickAddClaimType: Option.some("WIKIDATA_ID" as const),
          renderOverview: (h, onInspect) =>
            overviewClaim(h, {
              label: "Fontes & Bancos externos",
              sourceCount: items.length,
              body: [
                h.div
                  .pipe(css(chipsWrapStyle))
                  .children(
                    ...EffectArray.map(items, (link) =>
                      providerBadge(h, { provider: link.provider }),
                    ),
                  ),
              ],
              onInspect,
            }),
          renderSheet: (h, onQuickAdd) =>
            h.div.pipe(css(stackStyle)).children(
              appButton(h, {
                mode: "outline",
                size: "sm",
                onClick: () => onQuickAdd("WIKIDATA_ID"),
                children: ["+ Vincular ID Wikidata"],
              }),
              ...EffectArray.map(items, (link, index) =>
                appCard(h, {
                  kind: "compact",
                  children: [
                    providerBadge(h, { provider: link.provider }),
                    h.a
                      .key(`ext-link:${index}:${link.url}`)
                      .pipe(css(externalLinkStyle))
                      .attr("href", link.url)
                      .attr("target", "_blank")
                      .attr("rel", "noreferrer")
                      .children(
                        appText(h, {
                          element: "span",
                          appearance: "regular",
                          children: [`${link.label} ↗`],
                        }),
                      ),
                  ],
                }),
              ),
            ),
        }),
      })
    },
  })

export const buildIdentityProperties = <Msg>(): ReadonlyArray<PropertyDefinition<Msg>> => [
  defineCommonNamesProperty<Msg>(),
  defineScientificNamesProperty<Msg>(),
  defineArticleSummaryProperty<Msg>(),
  defineOriginProperty<Msg>(),
  defineTaxonomyProperty<Msg>(),
  defineBotanicalFamilyProperty<Msg>(),
  defineCultivarParentageProperty<Msg>(),
  definePhotoGalleryProperty<Msg>(),
  defineExternalLinksProperty<Msg>(),
]
