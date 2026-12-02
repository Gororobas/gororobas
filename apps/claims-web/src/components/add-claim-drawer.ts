import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import {
  AgroforestryStratum,
  type ClaimAdded,
  ClaimContext,
  ClaimData,
  type ClaimType,
  CrownForm,
  EdiblePlantPart,
  FiniteNumberRange,
  GbifTaxonId,
  NonEmptyTrimmedString,
  NonNegativeIntRange,
  PlantLifecycle,
  PlantUsage,
  PlantingMethod,
  PruningResponse,
  SuccessionalGroup,
  SupportedLanguage,
  SyntropediaPlantId,
  WikidataId,
  computeIncrementalArticleTextUpdate,
  projectArticleText,
} from "@gororobas/claims-domain"
import { plainTextToTiptapDocument } from "@gororobas/domain/rich-text/plain-text"
import { Style } from "@pleat/core"
import { css } from "@pleat/ui"
import { Array as EffectArray, HashMap, Option, Record, Result, Schema } from "effect"

import { formatTraitLabel } from "../lenses/labels.js"
import {
  appButton,
  appCard,
  appDrawer,
  appText,
  borderWidth,
  fontSize,
  radius,
  space,
  toneColors,
} from "../ui/index.js"

const formStackStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[3],
})

const fieldGroupStyle = Style.make({
  display: "flex",
  flexDirection: "column",
  gap: space[1],
})

const controlStyle = Style.make({
  inlineSize: "100%",
  paddingBlock: space[2],
  paddingInline: space[3],
  borderRadius: radius.md,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.controlBorder,
  backgroundColor: toneColors.background,
  color: toneColors.foreground,
  fontSize: fontSize.regular,
})

const textareaStyle = Style.make({
  inlineSize: "100%",
  minBlockSize: space[12],
  padding: space[3],
  borderRadius: radius.md,
  borderWidth: borderWidth.hairline,
  borderStyle: "solid",
  borderColor: toneColors.controlBorder,
  backgroundColor: toneColors.background,
  color: toneColors.foreground,
  fontSize: fontSize.regular,
})

const rangeRowStyle = Style.make({
  display: "flex",
  gap: space[2],
})

export const editableClaimTypes: ReadonlyArray<ClaimType> = [
  "NAME",
  "PRUNING_RESPONSE",
  "STRATUM",
  "SUCCESSIONAL_GROUP",
  "LIFECYCLE",
  "EDIBLE_PART",
  "PLANT_USAGE",
  "PLANTING_METHOD",
  "CROWN_FORM",
  "ORIGIN_TEXT",
  "SCIENTIFIC_NAME",
  "ARTICLE_TEXT",
  "HEIGHT_CM",
  "DAYS_TO_HARVEST",
  "WIKIDATA_ID",
  "GBIF_TAXON_ID",
  "SYNTROPEDIA_PLANT_ID",
]

const claimTypeLabelEntries = {
  NAME: "Nome popular",
  SCIENTIFIC_NAME: "Nome científico",
  ORIGIN_TEXT: "Origem & Distribuição",
  ARTICLE_TEXT: "Texto da planta (Loro CRDT)",
  PRUNING_RESPONSE: "Resposta à poda",
  STRATUM: "Estrato agroflorestal",
  SUCCESSIONAL_GROUP: "Grupo sucessional",
  LIFECYCLE: "Ciclo de vida",
  EDIBLE_PART: "Parte comestível",
  PLANT_USAGE: "Uso culinário / agroecológico",
  PLANTING_METHOD: "Método de plantio",
  CROWN_FORM: "Formato de copa",
  HEIGHT_CM: "Altura na maturidade (cm)",
  DAYS_TO_HARVEST: "Tempo até colheita (dias)",
  WIKIDATA_ID: "ID do Wikidata",
  GBIF_TAXON_ID: "ID de táxon GBIF",
  SYNTROPEDIA_PLANT_ID: "ID na Syntropedia",
} as const

const claimTypeLabelMap: HashMap.HashMap<string, string> = HashMap.fromIterable(
  Record.toEntries(claimTypeLabelEntries),
)

export const claimTypeLabel = (claimType: ClaimType): string =>
  Option.getOrElse(HashMap.get(claimTypeLabelMap, claimType), () => claimType)

const enumOptionsEntries = {
  PRUNING_RESPONSE: PruningResponse.literals,
  STRATUM: AgroforestryStratum.literals,
  SUCCESSIONAL_GROUP: SuccessionalGroup.literals,
  LIFECYCLE: PlantLifecycle.literals,
  EDIBLE_PART: EdiblePlantPart.literals,
  PLANT_USAGE: PlantUsage.literals,
  PLANTING_METHOD: PlantingMethod.literals,
  CROWN_FORM: CrownForm.literals,
} as const

const enumOptionsMap: HashMap.HashMap<string, ReadonlyArray<string>> = HashMap.fromIterable(
  Record.toEntries(enumOptionsEntries),
)

const enumOptionsForClaimType = (claimType: string): ReadonlyArray<string> =>
  Option.getOrElse(HashMap.get(enumOptionsMap, claimType), () => [])

export const defaultEnumForClaimType = (claimType: string): string =>
  Option.getOrElse(EffectArray.head(enumOptionsForClaimType(claimType)), () => "")

export const ClaimDraft = Schema.Struct({
  claimType: Schema.String,
  language: SupportedLanguage,
  textValue: Schema.String,
  enumValue: Schema.String,
  minValue: Schema.String,
  maxValue: Schema.String,
  contextText: Schema.String,
  noteText: Schema.String,
})

export type ClaimDraft = typeof ClaimDraft.Type

export const initialClaimDraft = (
  claimType: ClaimType = "PRUNING_RESPONSE",
  currentClaims: ReadonlyArray<ClaimAdded> = [],
): ClaimDraft => {
  const ptText = Option.match(projectArticleText(currentClaims, "pt"), {
    onNone: () => "",
    onSome: (projection) => projection.plainText,
  })

  return {
    claimType,
    language: "pt",
    textValue: claimType === "ARTICLE_TEXT" ? ptText : "",
    enumValue: defaultEnumForClaimType(claimType),
    minValue: "",
    maxValue: "",
    contextText: "",
    noteText: "",
  }
}

const matchLiteral = <const Literals extends ReadonlyArray<string>>(
  literals: Literals,
  raw: string,
): Option.Option<Literals[number]> => EffectArray.findFirst(literals, (lit) => lit === raw)

const buildEnumClaimData = (draft: ClaimDraft): Option.Option<ClaimData> => {
  if (draft.claimType === "PRUNING_RESPONSE") {
    return Option.map(matchLiteral(PruningResponse.literals, draft.enumValue), (value) =>
      ClaimData.cases.PRUNING_RESPONSE.make({
        value,
        seasonNote: Schema.decodeOption(NonEmptyTrimmedString)(draft.textValue),
      }),
    )
  }

  if (draft.claimType === "STRATUM") {
    return Option.map(matchLiteral(AgroforestryStratum.literals, draft.enumValue), (value) =>
      ClaimData.cases.STRATUM.make({ value }),
    )
  }

  if (draft.claimType === "SUCCESSIONAL_GROUP") {
    return Option.map(matchLiteral(SuccessionalGroup.literals, draft.enumValue), (value) =>
      ClaimData.cases.SUCCESSIONAL_GROUP.make({ value }),
    )
  }

  if (draft.claimType === "LIFECYCLE") {
    return Option.map(matchLiteral(PlantLifecycle.literals, draft.enumValue), (value) =>
      ClaimData.cases.LIFECYCLE.make({ value }),
    )
  }

  if (draft.claimType === "EDIBLE_PART") {
    return Option.map(matchLiteral(EdiblePlantPart.literals, draft.enumValue), (value) =>
      ClaimData.cases.EDIBLE_PART.make({ value }),
    )
  }

  if (draft.claimType === "PLANT_USAGE") {
    return Option.map(matchLiteral(PlantUsage.literals, draft.enumValue), (value) =>
      ClaimData.cases.PLANT_USAGE.make({ value }),
    )
  }

  if (draft.claimType === "PLANTING_METHOD") {
    return Option.map(matchLiteral(PlantingMethod.literals, draft.enumValue), (value) =>
      ClaimData.cases.PLANTING_METHOD.make({ value }),
    )
  }

  if (draft.claimType === "CROWN_FORM") {
    return Option.map(matchLiteral(CrownForm.literals, draft.enumValue), (value) =>
      ClaimData.cases.CROWN_FORM.make({ value }),
    )
  }

  return Option.none()
}

const buildRangeClaimData = (draft: ClaimDraft): Option.Option<ClaimData> => {
  const minRaw = draft.minValue.trim()

  const maxRaw = draft.maxValue.trim()

  const minOpt = minRaw === "" ? Option.none<number>() : Option.some(Number(minRaw))

  const maxOpt = maxRaw === "" ? Option.none<number>() : Option.some(Number(maxRaw))

  if (draft.claimType === "DAYS_TO_HARVEST") {
    return Option.map(
      Schema.decodeOption(NonNegativeIntRange)({
        minimum: Option.getOrNull(minOpt),
        maximum: Option.getOrNull(maxOpt),
      }),
      (range) => ClaimData.cases.DAYS_TO_HARVEST.make({ range }),
    )
  }

  if (draft.claimType === "HEIGHT_CM") {
    return Option.map(
      Schema.decodeOption(FiniteNumberRange)({
        minimum: Option.getOrNull(minOpt),
        maximum: Option.getOrNull(maxOpt),
      }),
      (range) => ClaimData.cases.HEIGHT_CM.make({ range }),
    )
  }

  return Option.none()
}

const collectExistingLoroUpdates = (
  claims: ReadonlyArray<ClaimAdded>,
  language: SupportedLanguage,
) =>
  EffectArray.filterMap(claims, (claim) =>
    ClaimData.guards.ARTICLE_TEXT(claim.data) && claim.data.language === language
      ? Result.succeed(claim.data.loroUpdate)
      : Result.failVoid,
  )

const buildTextOrIdClaimData = (
  draft: ClaimDraft,
  currentClaims: ReadonlyArray<ClaimAdded>,
): Option.Option<ClaimData> => {
  if (draft.claimType === "NAME") {
    return Option.map(Schema.decodeOption(NonEmptyTrimmedString)(draft.textValue), (val) =>
      ClaimData.cases.NAME.make({
        language: draft.language,
        value: val,
        gender: Option.none(),
      }),
    )
  }

  if (draft.claimType === "SCIENTIFIC_NAME") {
    return Option.map(Schema.decodeOption(NonEmptyTrimmedString)(draft.textValue), (val) =>
      ClaimData.cases.SCIENTIFIC_NAME.make({ value: val }),
    )
  }

  if (draft.claimType === "ORIGIN_TEXT") {
    return Option.map(Schema.decodeOption(NonEmptyTrimmedString)(draft.textValue), (val) =>
      ClaimData.cases.ORIGIN_TEXT.make({
        language: draft.language,
        value: val,
      }),
    )
  }

  if (draft.claimType === "WIKIDATA_ID") {
    return Option.map(Schema.decodeOption(WikidataId)(draft.textValue.trim()), (wikidataId) =>
      ClaimData.cases.WIKIDATA_ID.make({ wikidataId }),
    )
  }

  if (draft.claimType === "GBIF_TAXON_ID") {
    return Option.map(Schema.decodeOption(GbifTaxonId)(draft.textValue.trim()), (taxonId) =>
      ClaimData.cases.GBIF_TAXON_ID.make({ taxonId }),
    )
  }

  if (draft.claimType === "SYNTROPEDIA_PLANT_ID") {
    return Option.map(
      Schema.decodeOption(SyntropediaPlantId)(draft.textValue.trim()),
      (syntropediaPlantId) => ClaimData.cases.SYNTROPEDIA_PLANT_ID.make({ syntropediaPlantId }),
    )
  }

  if (draft.claimType === "ARTICLE_TEXT") {
    const refDoc = Option.map(projectArticleText(currentClaims, draft.language), (p) => p.document)

    const nextDocOpt = plainTextToTiptapDocument(draft.textValue, {
      referenceContent: Option.getOrUndefined(refDoc),
    })

    const prevUpdates = collectExistingLoroUpdates(currentClaims, draft.language)

    return Option.flatMap(nextDocOpt, (nextDoc) =>
      Option.map(computeIncrementalArticleTextUpdate(prevUpdates, nextDoc), (loroUpdate) =>
        ClaimData.cases.ARTICLE_TEXT.make({
          language: draft.language,
          loroUpdate,
        }),
      ),
    )
  }

  return Option.none()
}

export const buildClaimPayloadFromDraft = (params: {
  readonly draft: ClaimDraft
  readonly currentClaims: ReadonlyArray<ClaimAdded>
}): Option.Option<{
  readonly data: ClaimData
  readonly context: Option.Option<ClaimContext>
  readonly note: Option.Option<NonEmptyTrimmedString>
}> => {
  const context = Option.map(
    Schema.decodeOption(NonEmptyTrimmedString)(params.draft.contextText),
    (text) => ClaimContext.cases.TEXT.make({ text }),
  )

  const note = Schema.decodeOption(NonEmptyTrimmedString)(params.draft.noteText)

  const dataOpt = buildEnumClaimData(params.draft).pipe(
    Option.orElse(() => buildRangeClaimData(params.draft)),
    Option.orElse(() => buildTextOrIdClaimData(params.draft, params.currentClaims)),
  )

  return Option.map(dataOpt, (data) => ({ data, context, note }))
}

export interface AddClaimDrawerConfig<Msg> {
  readonly open: boolean
  readonly draft: ClaimDraft
  readonly submitting: boolean
  readonly errorText: Option.Option<string>
  readonly onClose: () => Msg
  readonly onChangeType: (value: string) => Msg
  readonly onChangeLanguage: (value: SupportedLanguage) => Msg
  readonly onChangeText: (value: string) => Msg
  readonly onChangeEnum: (value: string) => Msg
  readonly onChangeMin: (value: string) => Msg
  readonly onChangeMax: (value: string) => Msg
  readonly onChangeContext: (value: string) => Msg
  readonly onChangeNote: (value: string) => Msg
  readonly onSubmit: () => Msg
}

const renderEnumInputs = <Msg>(
  h: Html.H<Msg>,
  params: {
    readonly config: AddClaimDrawerConfig<Msg>
    readonly enumOptions: ReadonlyArray<string>
  },
): ReadonlyArray<View.Input<Msg>> => [
  h.div.pipe(css(fieldGroupStyle)).children(
    appText(h, { element: "label", appearance: "caption", children: ["Valor observado"] }),
    h.select
      .pipe(css(controlStyle))
      .value(params.config.draft.enumValue)
      .on("change", ({ value }) => params.config.onChangeEnum(value))
      .children(
        ...EffectArray.map(params.enumOptions, (code) =>
          h.option.attr("value", code).children(formatTraitLabel(code)),
        ),
      ),
  ),
  params.config.draft.claimType === "PRUNING_RESPONSE"
    ? h.div.pipe(css(fieldGroupStyle)).children(
        appText(h, {
          element: "label",
          appearance: "caption",
          children: ["Observação sazonal (opcional)"],
        }),
        h.input
          .attr("type", "text")
          .attr("placeholder", "Ex.: Rebrota mais forte após poda no início das chuvas")
          .value(params.config.draft.textValue)
          .pipe(css(controlStyle))
          .on("input", ({ value }) => params.config.onChangeText(value)),
      )
    : undefined,
]

const renderTextInputs = <Msg>(
  h: Html.H<Msg>,
  config: AddClaimDrawerConfig<Msg>,
): ReadonlyArray<View.Input<Msg>> => {
  const needsLanguage =
    config.draft.claimType === "NAME" ||
    config.draft.claimType === "ORIGIN_TEXT" ||
    config.draft.claimType === "ARTICLE_TEXT"

  return [
    needsLanguage
      ? h.div.pipe(css(fieldGroupStyle)).children(
          appText(h, { element: "label", appearance: "caption", children: ["Idioma"] }),
          h.select
            .pipe(css(controlStyle))
            .value(config.draft.language)
            .on("change", ({ value }) =>
              config.onChangeLanguage(
                Option.getOrElse(matchLiteral(SupportedLanguage.literals, value), () => "pt"),
              ),
            )
            .children(
              h.option.attr("value", "pt").children("Português (pt)"),
              h.option.attr("value", "en").children("English (en)"),
              h.option.attr("value", "es").children("Español (es)"),
            ),
        )
      : undefined,
    h.div.pipe(css(fieldGroupStyle)).children(
      appText(h, { element: "label", appearance: "caption", children: ["Conteúdo"] }),
      config.draft.claimType === "ARTICLE_TEXT"
        ? h.textarea
            .attr("placeholder", "Escreva os parágrafos sobre esta planta…")
            .value(config.draft.textValue)
            .pipe(css(textareaStyle))
            .on("input", ({ value }) => config.onChangeText(value))
        : h.input
            .attr("type", "text")
            .attr("placeholder", "Ex.: Mata-ratón / Q159803 / …")
            .value(config.draft.textValue)
            .pipe(css(controlStyle))
            .on("input", ({ value }) => config.onChangeText(value)),
    ),
  ]
}

const renderSpecificClaimInputs = <Msg>(
  h: Html.H<Msg>,
  config: AddClaimDrawerConfig<Msg>,
): ReadonlyArray<View.Input<Msg>> => {
  const enumOptions = enumOptionsForClaimType(config.draft.claimType)

  if (EffectArray.isReadonlyArrayNonEmpty(enumOptions)) {
    return renderEnumInputs(h, { config, enumOptions })
  }

  if (config.draft.claimType === "HEIGHT_CM" || config.draft.claimType === "DAYS_TO_HARVEST") {
    return [
      h.div.pipe(css(rangeRowStyle)).children(
        h.div.pipe(css(fieldGroupStyle)).children(
          appText(h, { element: "label", appearance: "caption", children: ["Mínimo"] }),
          h.input
            .attr("type", "number")
            .value(config.draft.minValue)
            .pipe(css(controlStyle))
            .on("input", ({ value }) => config.onChangeMin(value)),
        ),
        h.div.pipe(css(fieldGroupStyle)).children(
          appText(h, { element: "label", appearance: "caption", children: ["Máximo"] }),
          h.input
            .attr("type", "number")
            .value(config.draft.maxValue)
            .pipe(css(controlStyle))
            .on("input", ({ value }) => config.onChangeMax(value)),
        ),
      ),
    ]
  }

  return renderTextInputs(h, config)
}

export const renderAddClaimDrawer = <Msg>(
  h: Html.H<Msg>,
  config: AddClaimDrawerConfig<Msg>,
): View.Input<Msg> =>
  appDrawer(h, {
    open: config.open,
    title: "Nova afirmação na planta",
    subtitle: "Eventos imutáveis gravados com autoria e integrados ao vivo nas lentes.",
    onClose: config.onClose,
    children: [
      Option.isSome(config.errorText)
        ? appCard(h, {
            kind: "compact",
            tone: "destructive",
            children: [
              appText(h, {
                element: "p",
                appearance: "footnote",
                children: [config.errorText.value],
              }),
            ],
          })
        : undefined,
      h.form
        .pipe(css(formStackStyle))
        .on("submit", config.onSubmit(), { preventDefault: true })
        .children(
          h.div.pipe(css(fieldGroupStyle)).children(
            appText(h, {
              element: "label",
              appearance: "caption",
              children: ["Tipo de afirmação"],
            }),
            h.select
              .pipe(css(controlStyle))
              .value(config.draft.claimType)
              .on("change", ({ value }) => config.onChangeType(value))
              .children(
                ...EffectArray.map(editableClaimTypes, (kind) =>
                  h.option.attr("value", kind).children(claimTypeLabel(kind)),
                ),
              ),
          ),
          ...renderSpecificClaimInputs(h, config),
          h.div.pipe(css(fieldGroupStyle)).children(
            appText(h, {
              element: "label",
              appearance: "caption",
              children: ["Contexto ambiental ou de cultivo (opcional)"],
            }),
            h.input
              .attr("type", "text")
              .attr("placeholder", "Ex.: Mutirão no Sul da Bahia, solo argiloso")
              .value(config.draft.contextText)
              .pipe(css(controlStyle))
              .on("input", ({ value }) => config.onChangeContext(value)),
          ),
          h.div.pipe(css(fieldGroupStyle)).children(
            appText(h, {
              element: "label",
              appearance: "caption",
              children: ["Nota / Fonte de observação (opcional)"],
            }),
            h.input
              .attr("type", "text")
              .attr("placeholder", "Detalhes extras que contextualizam este relato")
              .value(config.draft.noteText)
              .pipe(css(controlStyle))
              .on("input", ({ value }) => config.onChangeNote(value)),
          ),
          appButton(h, {
            type: "submit",
            mode: "solid",
            size: "md",
            disabled: config.submitting,
            children: [config.submitting ? "Publicando…" : "Publicar afirmação"],
          }),
        ),
    ],
  })
