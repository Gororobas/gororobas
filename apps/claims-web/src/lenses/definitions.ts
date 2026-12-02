import {
  ClaimData,
  ObservedProviderData,
  extractLocalizedNames,
  extractOriginDescriptions,
  extractPruningResponses,
  extractScientificNames,
  extractTaxonomy,
  observationSuccessData,
} from "@gororobas/claims-domain"
import { Array as EffectArray, HashMap, Option, Result } from "effect"

import type { LensId } from "../routes.js"
import type { ArticleDataBundle } from "../services/jazz-session-service.js"
import { appCard, appText, chipView } from "../ui/index.js"
import { buildIdentityProperties } from "./identity-properties.js"
import { formatTraitLabel } from "./labels.js"
import { buildTraitProperties } from "./trait-properties.js"
import type {
  HeaderChipItem,
  LensDefinition,
  LensHeaderPayload,
  PropertyDefinition,
} from "./types.js"

export const buildPropertyRegistry = <Msg>(): HashMap.HashMap<string, PropertyDefinition<Msg>> => {
  const allProperties: ReadonlyArray<PropertyDefinition<Msg>> = [
    ...buildIdentityProperties<Msg>(),
    ...buildTraitProperties<Msg>(),
  ]

  return HashMap.fromIterable(EffectArray.map(allProperties, (prop) => [prop.id, prop] as const))
}

const pickDisplayNames = (bundle: ArticleDataBundle) => {
  const names = extractLocalizedNames({
    claims: bundle.claims,
    observations: bundle.observations,
    preferredLanguage: "pt",
  })

  const scientific = extractScientificNames(bundle.claims, bundle.observations)

  const commonTitle = Option.getOrElse(
    EffectArray.head(names),
    () =>
      ({
        name: "Planta sem nome registrado",
        language: "pt",
      }) as const,
  ).name

  const binomial = Option.getOrElse(
    EffectArray.head(scientific),
    () => ({ value: "Taxon não identificado" }) as const,
  ).value

  return { names, commonTitle, binomial }
}

const readQuickCodes = (bundle: ArticleDataBundle) => {
  const stratumClaim = EffectArray.findFirst(bundle.claims, (c) => ClaimData.guards.STRATUM(c.data))

  const lifecycleClaim = EffectArray.findFirst(bundle.claims, (c) =>
    ClaimData.guards.LIFECYCLE(c.data),
  )

  const successionalClaim = EffectArray.findFirst(bundle.claims, (c) =>
    ClaimData.guards.SUCCESSIONAL_GROUP(c.data),
  )

  const syntropediaObs = EffectArray.head(
    EffectArray.filterMap(bundle.observations, (obs) =>
      Option.match(observationSuccessData(obs), {
        onNone: () => Result.failVoid,
        onSome: (data) =>
          ObservedProviderData.guards.SYNTROPEDIA(data)
            ? Result.succeed(data.payload)
            : Result.failVoid,
      }),
    ),
  )

  const primaryStratum = Option.orElse(
    Option.flatMap(stratumClaim, (c) =>
      ClaimData.guards.STRATUM(c.data) ? Option.some(c.data.value) : Option.none(),
    ),
    () => Option.flatMap(syntropediaObs, (s) => EffectArray.head(s.strata)),
  )

  const primaryLifecycle = Option.flatMap(lifecycleClaim, (c) =>
    ClaimData.guards.LIFECYCLE(c.data) ? Option.some(c.data.value) : Option.none(),
  )

  const primarySuccessional = Option.orElse(
    Option.flatMap(successionalClaim, (c) =>
      ClaimData.guards.SUCCESSIONAL_GROUP(c.data) ? Option.some(c.data.value) : Option.none(),
    ),
    () => Option.flatMap(syntropediaObs, (s) => s.successionalGroup),
  )

  const claimEdibles = EffectArray.filterMap(bundle.claims, (c) =>
    ClaimData.guards.EDIBLE_PART(c.data)
      ? Result.succeed(formatTraitLabel(c.data.value))
      : Result.failVoid,
  )

  const externalEdibles = Option.match(syntropediaObs, {
    onNone: () => [],
    onSome: (s) => EffectArray.map(s.edibleParts, (part) => formatTraitLabel(part)),
  })

  const edibleLabels = EffectArray.dedupe([...claimEdibles, ...externalEdibles])

  return { primaryStratum, primaryLifecycle, primarySuccessional, edibleLabels }
}

const buildOverviewHeader = <Msg>(bundle: ArticleDataBundle): LensHeaderPayload<Msg> => {
  const { names, commonTitle, binomial } = pickDisplayNames(bundle)

  const { primaryStratum, primaryLifecycle } = readQuickCodes(bundle)

  const chips: Array<HeaderChipItem> = []

  if (Option.isSome(primaryLifecycle)) {
    chips.push({ label: formatTraitLabel(primaryLifecycle.value), appearance: "subtle" })
  }

  if (Option.isSome(primaryStratum)) {
    chips.push({ label: `Estrato ${formatTraitLabel(primaryStratum.value)}`, appearance: "accent" })
  }

  chips.push({ label: `${bundle.claims.length} relatos`, appearance: "tag" })

  return {
    eyebrow: "Lente · Visão geral",
    title: commonTitle,
    subtitle: binomial,
    chips,
    drawerTitle: "Identidade & Fontes desta planta",
    drawerSubtitle: "Resumo agregado de todas as afirmações e bancos externos.",
    renderDrawerBody: (h) => [
      appText(h, {
        element: "p",
        appearance: "regular",
        children: [
          `Esta ficha reúne ${bundle.claims.length} afirmações contribuídas e ${bundle.observations.length} observações externas recentes.`,
        ],
      }),
      appCard(h, {
        kind: "compact",
        children: [
          appText(h, {
            element: "p",
            appearance: "footnote",
            isMuted: true,
            children: [
              `Nomes registrados: ${EffectArray.map(names, (n) => n.name).join(", ") || commonTitle}`,
            ],
          }),
        ],
      }),
    ],
  }
}

const buildAgroforestryHeader = <Msg>(bundle: ArticleDataBundle): LensHeaderPayload<Msg> => {
  const { commonTitle, binomial } = pickDisplayNames(bundle)

  const { primaryStratum, primarySuccessional } = readQuickCodes(bundle)

  const pruning = extractPruningResponses(bundle.claims, bundle.observations)

  const chips: Array<HeaderChipItem> = []

  if (Option.isSome(primaryStratum)) {
    chips.push({
      label: `Estrato: ${formatTraitLabel(primaryStratum.value)}`,
      appearance: "accent",
    })
  }

  if (Option.isSome(primarySuccessional)) {
    chips.push({
      label: `Sucessão: ${formatTraitLabel(primarySuccessional.value)}`,
      appearance: "tag",
    })
  }

  Option.map(EffectArray.head(pruning), (topPruning) =>
    chips.push({
      label: `Poda: ${formatTraitLabel(topPruning.response)}`,
      appearance: "subtle",
    }),
  )

  return {
    eyebrow: "Lente · Agrofloresta Sintrópica",
    title: commonTitle,
    subtitle: `${binomial} · papel no consórcio`,
    chips,
    drawerTitle: "Consórcio & Manejo Sintrópico",
    drawerSubtitle: "Parâmetros prioritários para desenho de SAFs e manejo de poda.",
    renderDrawerBody: (h) => [
      appText(h, {
        element: "p",
        appearance: "regular",
        children: [
          "A lente de Agrofloresta destaca estrato, grupo sucessional, resposta à poda e plantas companheiras antes dos dados puramente taxonômicos.",
        ],
      }),
      appCard(h, {
        kind: "compact",
        children: [
          chipView(h, {
            label: Option.match(primaryStratum, {
              onNone: () => "Estrato não informado",
              onSome: (s) => `Estrato ${formatTraitLabel(s)}`,
            }),
            appearance: "accent",
          }),
        ],
      }),
    ],
  }
}

const buildCulinaryHeader = <Msg>(bundle: ArticleDataBundle): LensHeaderPayload<Msg> => {
  const { commonTitle, binomial } = pickDisplayNames(bundle)

  const { edibleLabels } = readQuickCodes(bundle)

  const origins = extractOriginDescriptions({
    claims: bundle.claims,
    observations: bundle.observations,
    language: "pt",
  })

  const chips: ReadonlyArray<HeaderChipItem> = EffectArray.match(edibleLabels, {
    onEmpty: () => [{ label: "Sem partes comestíveis listadas", appearance: "subtle" }],
    onNonEmpty: (parts) =>
      EffectArray.map(EffectArray.take(parts, 4), (label) => ({
        label,
        appearance: "tag" as const,
      })),
  })

  const firstOrigin = Option.map(EffectArray.head(origins), (o) => o.value)

  return {
    eyebrow: "Lente · Culinária & Aproveitamento",
    title: commonTitle,
    subtitle: Option.getOrElse(firstOrigin, () => binomial),
    chips,
    drawerTitle: "Partes Comestíveis & Tradições Culinárias",
    drawerSubtitle: "Recorte gastronômico e de uso alimentar a partir dos relatos da comunidade.",
    renderDrawerBody: (h) => [
      appText(h, {
        element: "p",
        appearance: "regular",
        children: [
          "A lente de Culinária traz para o topo as partes comestíveis, tempo até colheita, origem cultural e usos na cozinha.",
        ],
      }),
      Option.isSome(firstOrigin)
        ? appCard(h, {
            kind: "compact",
            children: [
              appText(h, {
                element: "p",
                appearance: "footnote",
                children: [`Origem: ${firstOrigin.value}`],
              }),
            ],
          })
        : undefined,
    ],
  }
}

const buildBotanyHeader = <Msg>(bundle: ArticleDataBundle): LensHeaderPayload<Msg> => {
  const { commonTitle, binomial } = pickDisplayNames(bundle)

  const taxonomy = extractTaxonomy(bundle.observations)

  const familyName = Option.orElse(taxonomy.family, () =>
    Option.map(
      EffectArray.findFirst(
        taxonomy.classification,
        (node) => node.taxonRank.toLowerCase() === "family",
      ),
      (node) => node.scientificName,
    ),
  )

  const chips: Array<HeaderChipItem> = []

  if (Option.isSome(familyName)) {
    chips.push({ label: `Família: ${familyName.value}`, appearance: "accent" })
  }

  if (EffectArray.isReadonlyArrayNonEmpty(taxonomy.classification)) {
    chips.push({ label: `${taxonomy.classification.length} táxons GBIF`, appearance: "subtle" })
  }

  return {
    eyebrow: "Lente · Botânica & Taxonomia",
    title: binomial,
    subtitle: `Nome popular principal: ${commonTitle}`,
    chips,
    drawerTitle: "Árvore Taxonômica & Nomenclatura",
    drawerSubtitle: "Hierarquia Catalogue of Life / GBIF, sinônimos e vouchers.",
    renderDrawerBody: (h) =>
      EffectArray.map(taxonomy.classification, (node) =>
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
  }
}

export const buildLenses = <Msg>(): readonly [
  LensDefinition<Msg>,
  LensDefinition<Msg>,
  LensDefinition<Msg>,
  LensDefinition<Msg>,
] => [
  {
    id: "overview",
    label: "Visão geral",
    summary: "Identidade, texto colaborativo, fotos e principais características de cultivo.",
    buildHeader: buildOverviewHeader,
    sections: [
      {
        id: "overview-media-bio",
        title: "Sobre & Registros Visuais",
        propertyIds: ["photo-gallery", "article-summary-text"],
      },
      {
        id: "overview-identity",
        title: "Identidade & Origem",
        propertyIds: ["common-names", "scientific-names", "origin"],
      },
      {
        id: "overview-growing",
        title: "Características principais",
        propertyIds: [
          "plant-lifecycle",
          "agroforestry-stratum",
          "mature-height",
          "days-to-harvest",
          "edible-parts",
          "culinary-system-usages",
        ],
      },
      {
        id: "overview-sources",
        title: "Fontes externas",
        propertyIds: ["external-links-ids"],
      },
    ],
  },
  {
    id: "agroforestry",
    label: "Agrofloresta",
    summary: "Estrato, grupo sucessional, manejo de poda, porte e consórcios sintrópicos.",
    buildHeader: buildAgroforestryHeader,
    sections: [
      {
        id: "saf-architecture",
        title: "Arquitetura & Manejo Sintrópico",
        propertyIds: [
          "agroforestry-stratum",
          "successional-group",
          "pruning-response",
          "crown-form",
          "crown-diameter",
          "mature-height",
          "leaf-persistence",
        ],
      },
      {
        id: "saf-establishment",
        title: "Implantação & Consórcios",
        propertyIds: [
          "planting-methods",
          "growth-form",
          "growth-rate",
          "companion-plants",
          "climate-zones",
          "temperature-range",
        ],
      },
      {
        id: "saf-context",
        title: "Usos no Sistema, Nomes & Notas",
        propertyIds: [
          "culinary-system-usages",
          "article-summary-text",
          "common-names",
          "scientific-names",
          "photo-gallery",
        ],
      },
    ],
  },
  {
    id: "culinary",
    label: "Culinária",
    summary: "Partes comestíveis, origem cultural, preparo e janela de colheita.",
    buildHeader: buildCulinaryHeader,
    sections: [
      {
        id: "culinary-kitchen",
        title: "Na Cozinha",
        propertyIds: [
          "edible-parts",
          "origin",
          "common-names",
          "culinary-system-usages",
          "article-summary-text",
        ],
      },
      {
        id: "culinary-garden",
        title: "Da Horta para o Prato",
        propertyIds: [
          "days-to-harvest",
          "plant-lifecycle",
          "planting-methods",
          "temperature-range",
        ],
      },
      {
        id: "culinary-media",
        title: "Referências Visuais & Identificação",
        propertyIds: ["photo-gallery", "scientific-names"],
      },
    ],
  },
  {
    id: "botany",
    label: "Botânica",
    summary: "Classificação taxonômica, nomenclatura científica, morfologia e sementes.",
    buildHeader: buildBotanyHeader,
    sections: [
      {
        id: "botany-taxonomy",
        title: "Nomenclatura & Classificação",
        propertyIds: [
          "scientific-names",
          "taxonomy-hierarchy",
          "botanical-family",
          "common-names",
          "origin",
          "cultivar-parentage",
        ],
      },
      {
        id: "botany-morphology",
        title: "Morfologia & Ecologia",
        propertyIds: [
          "growth-form",
          "leaf-persistence",
          "crown-form",
          "mature-height",
          "crown-diameter",
          "seed-storage-behavior",
          "climate-zones",
          "temperature-range",
        ],
      },
      {
        id: "botany-notes",
        title: "Descrição Botânica & Vouchers",
        propertyIds: ["article-summary-text", "photo-gallery", "external-links-ids"],
      },
    ],
  },
]

export const findLensDefinition = <Msg>(
  lenses: readonly [LensDefinition<Msg>, ...Array<LensDefinition<Msg>>],
  lensId: LensId,
): LensDefinition<Msg> =>
  Option.getOrElse(
    EffectArray.findFirst(lenses, (lens) => lens.id === lensId),
    () => lenses[0],
  )
