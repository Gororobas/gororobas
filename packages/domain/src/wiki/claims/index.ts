import { Schema } from "effect"

import { AnimalFeedingBehaviorsClaim } from "./animal-feeding-behaviors-claim.js"
import { AnimalRaisingExperienceClaim } from "./animal-raising-experience-claim.js"
import { AnimalUseOrRoleClaim } from "./animal-use-or-role-claim.js"
import { AreasOfWorkClaim } from "./areas-of-work-claim.js"
import { AudiovisualFormatClaim } from "./audiovisual-format-claim.js"
import { AuthorsClaim } from "./authors-claim.js"
import { BasedInPlacesClaim } from "./based-in-places-claim.js"
import { ContainedInPlaceClaim } from "./contained-in-place-claim.js"
import { ContentChannelClaim } from "./content-channel-claim.js"
import { CultivarOfClaim } from "./cultivar-of-claim.js"
import { DatePublishedClaim } from "./date-published-claim.js"
import { DirectorsClaim } from "./directors-claim.js"
import { FloraDoBrasilTaxonIdClaim } from "./flora-do-brasil-taxon-id-claim.js"
import { GbifTaxonIdClaim } from "./gbif-taxon-id-claim.js"
import { GeonamesIdClaim } from "./geonames-id-claim.js"
import { GoogleBooksVolumeIdClaim } from "./google-books-volume-id-claim.js"
import { InLanguageClaim } from "./in-language-claim.js"
import { IsbnClaim } from "./isbn-claim.js"
import { LeafPersistencesClaim } from "./leaf-persistences-claim.js"
import { MediaClaim } from "./media-claim.js"
import { NameClaim } from "./name-claim.js"
import { OrganizationActivePeriodClaim } from "./organization-active-period-claim.js"
import { OrganizationTypesClaim } from "./organization-types-claim.js"
import { OriginClaim } from "./origin-claim.js"
import { PersonLifespanClaim } from "./person-lifespan-claim.js"
import { PersonOccupationClaim } from "./person-occupation-claim.js"
import { PlaceKindsClaim } from "./place-kinds-claim.js"
import { PlantCalendarClaim } from "./plant-calendar-claim.js"
import { PlantDevelopmentCycleClaim } from "./plant-development-cycle-claim.js"
import { PlantGrowthFormsClaim } from "./plant-growth-forms-claim.js"
import { PlantLifecyclesClaim } from "./plant-lifecycles-claim.js"
import { PlantMatureHeightClaim } from "./plant-mature-height-claim.js"
import { PlantPropagationMethodsClaim } from "./plant-propagation-methods-claim.js"
import { PlantUseOrRoleClaim } from "./plant-use-or-role-claim.js"
import { PlantingExperienceClaim } from "./planting-experience-claim.js"
import { PowoTaxonIdClaim } from "./powo-taxon-id-claim.js"
import { PruningResponseClaim } from "./pruning-response-claim.js"
import { PublisherClaim } from "./publisher-claim.js"
import { RelatedToClaim } from "./related-to-claim.js"
import { ResourceFormatsClaim } from "./resource-formats-claim.js"
import { ResourceUrlClaim } from "./resource-url-claim.js"
import { SameAsClaim } from "./same-as-claim.js"
import { SeedGerminationTreatmentsClaim } from "./seed-germination-treatments-claim.js"
import { SeedStorageBehaviorClaim } from "./seed-storage-behavior-claim.js"
import { StrataClaim } from "./strata-claim.js"
import { SuccessionalGroupsClaim } from "./successional-groups-claim.js"
import { SuggestedKindClaim } from "./suggested-kind-claim.js"
import { SyntropediaPlantIdClaim } from "./syntropedia-plant-id-claim.js"
import { TmdbIdClaim } from "./tmdb-id-claim.js"
import { ToolUsesClaim } from "./tool-uses-claim.js"
import { UsdaPlantsSymbolClaim } from "./usda-plants-symbol-claim.js"
import { WebsiteClaim } from "./website-claim.js"
import { WhosOnFirstIdClaim } from "./whos-on-first-id-claim.js"
import { WikidataIdClaim } from "./wikidata-id-claim.js"

export const Claim = Schema.Union([
  AnimalFeedingBehaviorsClaim,
  AnimalRaisingExperienceClaim,
  AnimalUseOrRoleClaim,
  AreasOfWorkClaim,
  AudiovisualFormatClaim,
  AuthorsClaim,
  BasedInPlacesClaim,
  ContainedInPlaceClaim,
  ContentChannelClaim,
  CultivarOfClaim,
  DatePublishedClaim,
  PlantDevelopmentCycleClaim,
  DirectorsClaim,
  FloraDoBrasilTaxonIdClaim,
  GbifTaxonIdClaim,
  GeonamesIdClaim,
  GoogleBooksVolumeIdClaim,
  PlantGrowthFormsClaim,
  PlantMatureHeightClaim,
  MediaClaim,
  InLanguageClaim,
  IsbnClaim,
  LeafPersistencesClaim,
  PlantLifecyclesClaim,
  PersonLifespanClaim,
  PersonOccupationClaim,
  OrganizationTypesClaim,
  OriginClaim,
  PlaceKindsClaim,
  PlantCalendarClaim,
  PlantUseOrRoleClaim,
  PlantingExperienceClaim,
  PlantPropagationMethodsClaim,
  PowoTaxonIdClaim,
  PublisherClaim,
  RelatedToClaim,
  ResourceFormatsClaim,
  ResourceUrlClaim,
  SameAsClaim,
  SeedGerminationTreatmentsClaim,
  SeedStorageBehaviorClaim,
  StrataClaim,
  SuccessionalGroupsClaim,
  SuggestedKindClaim,
  SyntropediaPlantIdClaim,
  TmdbIdClaim,
  ToolUsesClaim,
  UsdaPlantsSymbolClaim,
  WebsiteClaim,
  WhosOnFirstIdClaim,
  WikidataIdClaim,
  NameClaim,
  PruningResponseClaim,
  OrganizationActivePeriodClaim,
])
