import { Schema } from "effect"

import { FloraDoBrasilTaxonId } from "../../common/external-identifiers.js"
import { NonEmptyTrimmedString } from "../../common/primitives.js"
import type { PlantGrowthForm } from "../enums.js"

/**
 * Flora e Funga do Brasil (REFLORA / Jardim Botânico do Rio de Janeiro) normalized taxon record.
 * Published via JBRJ IPT as a Darwin Core Archive (and mirrored on GBIF) under CC-BY 4.0.
 */

export const FloraDoBrasilOrigin = Schema.Literals(["NATIVE", "NATURALIZED", "CULTIVATED"])
export type FloraDoBrasilOrigin = typeof FloraDoBrasilOrigin.Type

export const FloraDoBrasilLifeForm = Schema.Literals([
  "ARVORE",
  "ARBUSTO",
  "SUBARBUSTO",
  "ERVA",
  "LIANA_VOLUVEL_TREPADEIRA",
  "PALMEIRA",
  "BAMBU",
  "SUCULENTA",
  "DRACENOIDE",
  "ALMOFADA",
  "AQUATICA",
])

export type FloraDoBrasilLifeForm = typeof FloraDoBrasilLifeForm.Type

export const FloraDoBrasilSubstrate = Schema.Literals([
  "TERRICOLA",
  "EPIFITA",
  "HEMIEPIFITA",
  "RUPICOLA",
  "SAXICOLA",
  "AQUATICA",
  "HEMI_PARASITA",
  "PARASITA",
  "SAPROFITA",
])

export type FloraDoBrasilSubstrate = typeof FloraDoBrasilSubstrate.Type

export const FloraDoBrasilDomain = Schema.Literals([
  "AMAZONIA",
  "CAATINGA",
  "CERRADO",
  "MATA_ATLANTICA",
  "PAMPA",
  "PANTANAL",
])

export type FloraDoBrasilDomain = typeof FloraDoBrasilDomain.Type

const BrazilianStateCode = Schema.Literals([
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
])

const FloraDoBrasilVernacularName = Schema.Struct({
  name: NonEmptyTrimmedString,
  locality: Schema.NullOr(NonEmptyTrimmedString),
})

export const FloraDoBrasilTaxon = Schema.Struct({
  taxonId: FloraDoBrasilTaxonId,
  scientificName: NonEmptyTrimmedString,
  scientificNameAuthorship: Schema.NullOr(NonEmptyTrimmedString),
  acceptedNameUsageId: Schema.NullOr(FloraDoBrasilTaxonId),
  taxonomicStatus: NonEmptyTrimmedString,
  taxonRank: NonEmptyTrimmedString,
  kingdom: Schema.NullOr(NonEmptyTrimmedString),
  phylum: Schema.NullOr(NonEmptyTrimmedString),
  class: Schema.NullOr(NonEmptyTrimmedString),
  order: Schema.NullOr(NonEmptyTrimmedString),
  family: Schema.NullOr(NonEmptyTrimmedString),
  genus: Schema.NullOr(NonEmptyTrimmedString),
  specificEpithet: Schema.NullOr(NonEmptyTrimmedString),
  infraspecificEpithet: Schema.NullOr(NonEmptyTrimmedString),
  lifeForms: Schema.Array(FloraDoBrasilLifeForm),
  substrates: Schema.Array(FloraDoBrasilSubstrate),
  origin: Schema.NullOr(FloraDoBrasilOrigin),
  isEndemic: Schema.NullOr(Schema.Boolean),
  phytogeographicDomains: Schema.Array(FloraDoBrasilDomain),
  vegetationTypes: Schema.Array(NonEmptyTrimmedString),
  occurrenceStates: Schema.Array(BrazilianStateCode),
  vernacularNames: Schema.Array(FloraDoBrasilVernacularName),
  synonyms: Schema.Array(NonEmptyTrimmedString),
  references: Schema.NullOr(NonEmptyTrimmedString),
  modified: Schema.NullOr(Schema.String),
})

export type FloraDoBrasilTaxon = typeof FloraDoBrasilTaxon.Type

const GROWTH_FORMS_BY_LIFE_FORM = {
  ARVORE: ["TREE"],
  ARBUSTO: ["SHRUB"],
  SUBARBUSTO: ["SHRUB"],
  ERVA: ["HERB"],
  LIANA_VOLUVEL_TREPADEIRA: ["VINE"],
  PALMEIRA: ["PALM"],
  BAMBU: ["GRAMINOID"],
  SUCULENTA: ["SUCCULENT"],
  DRACENOIDE: ["SHRUB"],
  ALMOFADA: ["HERB"],
  AQUATICA: ["AQUATIC"],
} as const satisfies {
  readonly [LifeForm in FloraDoBrasilLifeForm]: ReadonlyArray<PlantGrowthForm>
}

/** Epiphytism and aquatic habitat are recorded in REFLORA's `substrates`, not `lifeForms`. */
const GROWTH_FORMS_BY_SUBSTRATE = {
  TERRICOLA: [],
  EPIFITA: ["EPIPHYTE"],
  HEMIEPIFITA: ["EPIPHYTE"],
  RUPICOLA: [],
  SAXICOLA: [],
  AQUATICA: ["AQUATIC"],
  HEMI_PARASITA: [],
  PARASITA: [],
  SAPROFITA: [],
} as const satisfies {
  readonly [Substrate in FloraDoBrasilSubstrate]: ReadonlyArray<PlantGrowthForm>
}

export const FLORA_DO_BRASIL_ENUM_MAPPING = {
  lifeForm: GROWTH_FORMS_BY_LIFE_FORM,
  substrate: GROWTH_FORMS_BY_SUBSTRATE,
} as const
