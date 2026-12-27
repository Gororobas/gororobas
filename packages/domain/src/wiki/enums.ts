import { Schema } from "effect"

export const AgroforestryStratum = Schema.Literals(["EMERGENT", "HIGH", "MEDIUM", "LOW", "GROUND"])
export type AgroforestryStratum = typeof AgroforestryStratum.Type

export const PlantPart = Schema.Literals([
  "WHOLE_PLANT",
  "FRUIT",
  "FLOWER",
  "LEAF",
  "STEM", // Trunks and their wood included
  "SEED",
  "BARK",
  "BULB",
  "SPROUT",
  "ROOT",
  "TUBER",
  "RHIZOME",
  "SAP", // Latex, resins and juices
  "PEEL",
  "PALM_HEART",
])

export type PlantPart = typeof PlantPart.Type

/** A plant's habit / growth form. */
export const PlantGrowthForm = Schema.Literals([
  "TREE",
  "SHRUB",
  "HERB",
  "VINE",
  "GRAMINOID",
  "PALM",
  "SUCCULENT",
  "AQUATIC",
  "EPIPHYTE",
  "FERN",
])

export type PlantGrowthForm = typeof PlantGrowthForm.Type

/** How tall a plant grows when mature, in human-scale tiers rather than exact measurements. */
export const PlantMatureHeight = Schema.Literals([
  "UNDER_1M", // Ground/low: herbs, groundcovers, below waist
  "FROM_1_TO_3M", // Human scale: reachable by hand, easy pruning without tools
  "FROM_3_TO_8M", // Small/medium tree: ladder or pole pruner (~1–2 stories)
  "FROM_8_TO_15M", // Tall canopy: full tree canopy (~3–5 stories)
  "OVER_15M", // Giant/emergent: towering trees (eucalyptus, sumaúma, Brazil nut / castanheira)
])

export type PlantMatureHeight = typeof PlantMatureHeight.Type

/** How fast a plant grows compared to others of its growth form. */
export const PlantGrowthRate = Schema.Literals(["SLOW", "MODERATE", "FAST"])
export type PlantGrowthRate = typeof PlantGrowthRate.Type

/** How well a plant recovers from pruning, which syntropic management relies on. */
export const PlantPruningResponse = Schema.Literals(["GOOD", "MODERATE", "POOR", "INTOLERANT"])
export type PlantPruningResponse = typeof PlantPruningResponse.Type

/**
 * When a plant lives in natural succession, as syntropic agriculture groups them: placentas
 * prepare the ground, secondaries follow, and climax species close the cycle. Ordered by lifespan.
 */
export const SuccessionalGroup = Schema.Literals([
  "PLACENTA_1", // Live up to ~6 months
  "PLACENTA_2", // Up to ~2 years
  "SECONDARY_1", // Up to ~10–15 years
  "SECONDARY_2", // Up to ~25–50 years
  "CLIMAX", // Up to centuries
])

export type SuccessionalGroup = typeof SuccessionalGroup.Type

/** Whether a plant keeps its leaves through the year. */
export const LeafPersistence = Schema.Literals(["EVERGREEN", "SEMI_DECIDUOUS", "DECIDUOUS"])
export type LeafPersistence = typeof LeafPersistence.Type

/** How seeds survive drying and cold storage, which decides how seed banks keep them. */
export const SeedStorageBehavior = Schema.Literals([
  "ORTHODOX", // Survive drying and freezing for years
  "INTERMEDIATE", // Survive some drying, but not freezing
  "RECALCITRANT", // Die when dried: sown fresh
])

export type SeedStorageBehavior = typeof SeedStorageBehavior.Type

/** Pre-germination treatments used to overcome seed dormancy and help seeds sprout. */
export const SeedGerminationTreatment = Schema.Literals([
  "NONE", // Sprouts readily without treatment
  "SOAKING", // Water soak (warm or room temperature)
  "SCARIFICATION", // Mechanical nicking/sanding or hot water to break hard seed coats
  "COLD_STRATIFICATION", // Cold, moist period mimicking winter
  "WARM_STRATIFICATION", // Warm, moist period
  "LIGHT_EXPOSURE", // Surface-sown; requires light to germinate
  "FERMENTATION", // Fermenting pulp or mucilage off before sowing
  "SMOKE_OR_FIRE", // Fire- or smoke-adapted species (e.g., Cerrado)
  "OTHER", // Described in the claim's note
])

export type SeedGerminationTreatment = typeof SeedGerminationTreatment.Type

export const TreeCrownShape = Schema.Literals([
  "ROUNDED",
  "SPREADING",
  "UMBRELLA",
  "CONICAL",
  "IRREGULAR",
])

export type TreeCrownShape = typeof TreeCrownShape.Type

/** Broad climates a plant occurs in. Specific places a plant grows in are `growsIn` relations.
 * @todo review and possibly expand
 */
export const ClimateZone = Schema.Literals([
  "TROPICAL",
  "SUBTROPICAL",
  "MEDITERRANEAN",
  "TEMPERATE",
  "SEMI_ARID",
  "ARID",
])

export type ClimateZone = typeof ClimateZone.Type

export const PlantLifecycle = Schema.Literals(["SEMIANNUAL", "ANNUAL", "BIENNIAL", "PERENNIAL"])
export type PlantLifecycle = typeof PlantLifecycle.Type

/** Direct ways people harvest or use a plant (often tied to a specific plant part). */
export const PlantDirectUse = Schema.Literals([
  "FOOD",
  "SEASONING",
  "DRINK",
  "ANIMAL_FEED",
  "CONSTRUCTION",
  "COSMETIC",
  "MEDICINAL",
  "ORNAMENTAL",
  "RITUALISTIC",
  "FUEL", // Firewood and charcoal
  "MATERIAL", // Fibers, resins, dyes, latex, tannins, craft materials
])

export type PlantDirectUse = typeof PlantDirectUse.Type

/** Safety or edibility warnings about a plant or specific plant part. */
export const PlantHazard = Schema.Literals([
  "INEDIBLE", // Not eaten, though it may do no harm
  "POISONOUS", // Harms people who eat or touch it
])

export type PlantHazard = typeof PlantHazard.Type

/** Whole-plant agroecological functions in a cultivated or wild system. */
export const PlantEcologicalRole = Schema.Literals([
  "MOTHER_TREE", // Fast-growing trees that facilitate other plants in an agroforest
  "ORGANIC_MATTER",
  "POLLINATOR_SUPPORT",
  "WILDLIFE_FOOD",
  "SOIL_COVER",
  "ECOSYSTEM_SERVICE",
  "NITROGEN_FIXATION",
  "BIOCONTROL", // Repelling or controlling pests and diseases
])

export type PlantEcologicalRole = typeof PlantEcologicalRole.Type

/** All plant uses, hazards and ecological roles combined (for legacy consumers and flat lookups). */
export const PlantUsageByHumans = Schema.Literals([
  ...PlantDirectUse.literals,
  ...PlantHazard.literals,
  ...PlantEcologicalRole.literals,
])

export type PlantUsageByHumans = typeof PlantUsageByHumans.Type

export const PlantPropagationMethod = Schema.Literals([
  "SEED",
  "STEM_CUTTING",
  "ROOT_CUTTING",
  "RHIZOME",
  "TUBER",
  "GRAFT",
  "BULB",
  "DIVISION",
  "LAYERING", // Rooting a branch while it's still attached to the plant: tip and air layering
  "OFFSET", // Suckers, runners and bulbils: plantlets the plant produces by itself
  "SPORE", // Ferns and other spore-bearing plants
])

export type PlantPropagationMethod = typeof PlantPropagationMethod.Type

/** How a person planted a plant in their own experience (biological propagation methods plus nursery seedlings). */
export const PlantingMethod = Schema.Literals(["SEEDLING", ...PlantPropagationMethod.literals])

export type PlantingMethod = typeof PlantingMethod.Type

export const AnimalFeedingBehavior = Schema.Literals([
  "PLANT_EATER", // Cattle eat grass; bees feed on nectar and pollen.
  "ANIMAL_EATER", // Owls eat mice; swallows eat insects.
  "OMNIVORE", // Pigs and chickens eat both plants and animals.
  "SCAVENGER", // Vultures and hyenas eat carrion.
  "DEAD_MATTER_EATER", // Earthworms and woodlice eat decaying organic matter.
  "FILTER_FEEDER", // Oysters and mussels filter food from water.
  "PARASITE", // Ticks and fleas feed on living hosts.
])

export type AnimalFeedingBehavior = typeof AnimalFeedingBehavior.Type

/** Direct ways people keep, harvest from, or work with an animal. */
export const AnimalDirectUse = Schema.Literals([
  "WORK", // Draft and transport: oxen pull plows, donkeys carry loads, horses carry riders.
  "HUMAN_FOOD", // Fish provide meat; hens lay eggs; bees make honey.
  "ANIMAL_FEED", // Insect larvae and fish meal feed livestock.
  "MATERIAL", // Leather, wax, wool, silk.
  "FERTILIZER", // Manure and worm castings nourish soil.
  "GUARDIAN", // Dogs protect livestock; geese guard farms.
  "COMPANIONSHIP", // Dogs and cats kept as companions.
  "ORNAMENTAL", // Peacocks and ornamental fish kept for display.
  "MEDICINAL", // Traditional or clinical medicinal uses.
  "RITUALISTIC", // Animals featured in ceremonies and traditions.
])

export type AnimalDirectUse = typeof AnimalDirectUse.Type

/** Agroecological functions an animal performs in cultivated or wild systems. */
export const AnimalEcologicalRole = Schema.Literals([
  "POLLINATION", // Bees, bats, hummingbirds and other pollinators.
  "PEST_CONTROL", // Ducks eat slugs; ladybirds eat aphids; parasitoid wasps control caterpillars.
  "SEED_DISPERSAL", // Toucans, bats, agoutis and other dispersers.
  "SOIL_BUILDING", // Earthworms, ants and termites aerate and build soil structure.
  "DECOMPOSITION", // Carrion eaters, dung beetles and detritivores recycling organic matter.
])

export type AnimalEcologicalRole = typeof AnimalEcologicalRole.Type

/** Practical hazards or conflicts people experience with an animal. */
export const AnimalHazard = Schema.Literals([
  "VENOMOUS", // Bites or stings with venom.
  "DISEASE_VECTOR", // Transmits diseases to humans, livestock or crops.
  "CROP_PEST", // Damages or consumes cultivated plants.
  "LIVESTOCK_PREDATOR", // Preys on farm animals.
])

export type AnimalHazard = typeof AnimalHazard.Type

export const ToolUsage = Schema.Literals([
  "HAND_TOOL",
  "IRRIGATION",
  "SOIL_PREPARATION",
  "PLANTING",
  "HARVEST",
  "PROCESSING",
  "STORAGE",
  "MEASUREMENT",
  "PROTECTION",
  "MACHINERY",
  "INFRASTRUCTURE",
])

export type ToolUsage = typeof ToolUsage.Type

export const ContentChannelType = Schema.Literals([
  "YOUTUBE",
  "PODCAST",
  "NEWSLETTER",
  "MAGAZINE",
  "RADIO",
  "OTHER",
])

export type ContentChannelType = typeof ContentChannelType.Type

/** What kind of collective a `NOTEWORTHY_ORGANIZATION` wiki entity is. */
export const OrganizationType = Schema.Literals([
  "COLLECTIVE", // Informal groups: community gardens, mutirões, seed guardians
  "COOPERATIVE", // Producer, consumer and credit cooperatives and associations
  "FARM", // Sítios, roças, agroforests and other productive units
  "TERRITORY", // Assentamentos, quilombos, indigenous lands and traditional communities
  "SOCIAL_MOVEMENT", // Organized movements such as the MST or La Via Campesina
  "NETWORK", // Networks and coalitions of groups, such as the ANA
  "NONPROFIT", // NGOs and civil-society institutes
  "EDUCATIONAL_INSTITUTION", // Schools, universities and training centers
  "RESEARCH_ORGANIZATION", // Research groups and centers
  "PUBLIC_AGENCY", // Government agencies and programs, such as extension services
  "MEDIA_ORGANIZATION", // Independent media and publishers
  "BUSINESS", // Shops, restaurants and other companies
  "OTHER",
])

export type OrganizationType = typeof OrganizationType.Type

export const ResourceFormat = Schema.Literals([
  "SOCIAL_MEDIA",
  "VIDEO",
  "ARTICLE",
  "PODCAST",
  "COURSE",
  "ACADEMIC_WORK",
  "DATASET",
  "OTHER",
])

export type ResourceFormat = typeof ResourceFormat.Type

export const AudiovisualFormat = Schema.Literals(["FILM", "SERIES"])
export type AudiovisualFormat = typeof AudiovisualFormat.Type

export const RaisingOutcome = Schema.Literals(["WENT_WELL", "STRUGGLED", "FAILED"])

export type RaisingOutcome = typeof RaisingOutcome.Type

/** What to mind before eating, drinking or otherwise using a plant part. */
export const PlantUsePrecaution = Schema.Literals([
  "MUST_BE_PREPARED", // Cassava root
  "ONLY_WHEN_RIPE", // Ackee
  "ONLY_WHEN_YOUNG", // Tender shoots and leaves
  "IN_SMALL_AMOUNTS", // Starfruit, sorrel
  "NOT_FOR_EVERYONE", // Who and why goes in the claim's note
])

export type PlantUsePrecaution = typeof PlantUsePrecaution.Type

/** What happens to a plant at a certain time of the year, every year. */
export const PlantCalendarActivity = Schema.Literals([
  "PLANTING",
  "FLOWERING",
  "FRUITING",
  "HARVEST",
  "PRUNING",
  "SEED_COLLECTION",
])

export type PlantCalendarActivity = typeof PlantCalendarActivity.Type

/** The moments a plant's development is timed between, in the order they happen. */
export const PlantDevelopmentStage = Schema.Literals([
  "SOWING",
  "GERMINATION",
  "PLANTING", // Seedlings, cuttings and tubers going into the ground they'll grow in
  "FLOWERING",
  "FRUITING",
  "FIRST_HARVEST",
  "LAST_HARVEST",
])

export type PlantDevelopmentStage = typeof PlantDevelopmentStage.Type
