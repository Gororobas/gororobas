import { HashMap, Option, Record } from "effect"

const stratumRecord = {
  EMERGENT: "Emergente",
  HIGH: "Alto",
  MEDIUM: "Médio",
  LOW: "Baixo",
  GROUND_COVER: "Cobertura de solo",
} as const

const successionalRecord = {
  PLACENTA_I: "Placenta I",
  PLACENTA_II: "Placenta II",
  PLACENTA_III: "Placenta III",
  SECONDARY_I: "Secundária I",
  SECONDARY_II: "Secundária II",
  SECONDARY_III: "Secundária III",
  CLIMAX: "Clímax",
} as const

const lifecycleRecord = {
  ANNUAL: "Anual",
  BIENNIAL: "Bienal",
  PERENNIAL: "Perene",
  SEMI_PERENNIAL: "Semiperene",
} as const

const pruningRecord = {
  GOOD: "Boa rebrote após poda",
  MODERATE: "Rebrota moderada",
  POOR: "Pouca tolerância à poda",
  INTOLERANT: "Não tolera poda",
} as const

const ediblePartRecord = {
  FRUIT: "Fruto",
  LEAF: "Folha",
  FLOWER: "Flor",
  SEED: "Semente",
  ROOT: "Raiz",
  TUBER: "Tubérculo",
  STEM: "Caule",
  BARK: "Casca",
  SAP: "Seiva",
  SHOOT: "Broto",
  RHIZOME: "Rizoma",
  BULB: "Bulbo",
} as const

const usageRecord = {
  HUMAN_FOOD: "Alimentação humana",
  ANIMAL_FEED: "Forragem animal",
  GREEN_MANURE: "Adubação verde",
  BIOMASS: "Produção de biomassa",
  NITROGEN_FIXATION: "Fixação de nitrogênio",
  MULCH: "Cobertura morta",
  WINDBREAK: "Quebra-vento",
  LIVE_FENCE: "Cerca viva",
  SHADE: "Sombreamento",
  TIMBER: "Madeira",
  FIREWOOD: "Lenha",
  MEDICINAL: "Medicinal",
  HONEY_PLANT: "Melífera",
  ORNAMENTAL: "Ornamental",
  FIBER: "Fibra",
  SEASONING: "Tempero / Condimento",
  BEVERAGE: "Bebida / Infusão",
  OIL: "Óleo",
  PEST_REPELLENT: "Repelente / Controle biológico",
  EROSION_CONTROL: "Controle de erosão",
  SOIL_REMEDIATION: "Recuperação de solo",
  PIONEER: "Espécie pioneira",
} as const

const growthFormRecord = {
  TREE: "Árvore",
  SHRUB: "Arbusto",
  HERB: "Herbácea",
  VINE: "Trepadeira / Cipó",
  PALM: "Palmeira",
  BAMBOO: "Bambu",
  SUCCULENT: "Suculenta",
  GRASS: "Gramínea",
  FERN: "Samambaia",
} as const

const growthRateRecord = {
  SLOW: "Lento",
  MODERATE: "Moderado",
  FAST: "Rápido",
  VERY_FAST: "Muito rápido",
} as const

const leafPersistenceRecord = {
  EVERGREEN: "Perenifólia",
  DECIDUOUS: "Caducifólia",
  SEMI_DECIDUOUS: "Semicaducifólia",
} as const

const crownFormRecord = {
  UMBRELLA: "Em guarda-chuva",
  CONICAL: "Cônica",
  COLUMNAR: "Colunar",
  ROUNDED: "Arredondada",
  SPREADING: "Espalhada / Copa aberta",
  WEEPING: "Pendente",
  IRREGULAR: "Irregular",
  VASE: "Em taça",
} as const

const plantingMethodRecord = {
  DIRECT_SEED: "Semente direta",
  SEEDLING: "Muda",
  CUTTING: "Estaquia",
  DIVISION: "Divisão de touceira",
  GRAFTING: "Enxertia",
  AIR_LAYERING: "Alporquia",
  TUBER: "Tubérculo / Rama",
} as const

const seedStorageRecord = {
  ORTHODOX: "Ortodoxa",
  INTERMEDIATE: "Intermediária",
  RECALCITRANT: "Recalcitrante",
} as const

const lookupLabelMap: HashMap.HashMap<string, string> = HashMap.fromIterable([
  ...Record.toEntries(stratumRecord),
  ...Record.toEntries(successionalRecord),
  ...Record.toEntries(lifecycleRecord),
  ...Record.toEntries(pruningRecord),
  ...Record.toEntries(ediblePartRecord),
  ...Record.toEntries(usageRecord),
  ...Record.toEntries(growthFormRecord),
  ...Record.toEntries(growthRateRecord),
  ...Record.toEntries(leafPersistenceRecord),
  ...Record.toEntries(crownFormRecord),
  ...Record.toEntries(plantingMethodRecord),
  ...Record.toEntries(seedStorageRecord),
])

export const formatTraitLabel = (code: string): string =>
  Option.getOrElse(HashMap.get(lookupLabelMap, code), () => code.replace(/_/g, " "))

export const formatNumericRangeText = (params: {
  readonly minimum: Option.Option<number>
  readonly maximum: Option.Option<number>
  readonly unit: string
  readonly scale?: number
}): string => {
  const factor = params.scale ?? 1

  const formatNum = (raw: number): string => {
    const scaled = raw * factor

    return Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(1)
  }

  if (Option.isSome(params.minimum) && Option.isSome(params.maximum)) {
    const minText = formatNum(params.minimum.value)
    const maxText = formatNum(params.maximum.value)

    return minText === maxText
      ? `${minText} ${params.unit}`
      : `${minText} – ${maxText} ${params.unit}`
  }

  if (Option.isSome(params.minimum)) {
    return `≥ ${formatNum(params.minimum.value)} ${params.unit}`
  }

  if (Option.isSome(params.maximum)) {
    return `≤ ${formatNum(params.maximum.value)} ${params.unit}`
  }

  return "—"
}
