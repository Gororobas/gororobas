/**
 * Enum types for domain entities.
 * Using Schema.Literals for type-safe enum values.
 */
import { Schema } from "effect"

/**
 * Order matters: the first language is the web app's default, and content falls back through the
 * others in this order when the requested language is missing.
 */
export const SupportedLanguage = Schema.Literals(["en", "pt", "es"])
export type SupportedLanguage = typeof SupportedLanguage.Type

export const TrustedAccessLevel = Schema.Literals([
  "COMMUNITY", // Has been approved and has access to public & community content
  "MODERATOR", // Can trust or block newcomers, censor or reapprove content, and evaluate revisions
  "ADMIN", // Moderator access + manage other moderators and admins
])

export type TrustedAccessLevel = typeof TrustedAccessLevel.Type

export const PlatformAccessLevel = Schema.Literals([
  ...TrustedAccessLevel.literals,
  "NEWCOMER", // Just signed up, limited access
  "BLOCKED", // Has been blocked by a moderator or admin, same access as visitors
])

export type PlatformAccessLevel = typeof PlatformAccessLevel.Type

export const PlatformAccessLevelOrVisitor = Schema.Literals([
  ...PlatformAccessLevel.literals,
  "VISITOR",
])
export type PlatformAccessLevelOrVisitor = typeof PlatformAccessLevelOrVisitor.Type

export const ModerationStatus = Schema.Literals([
  "APPROVED_BY_DEFAULT",
  "CENSORED",
  "REAPPROVED_AFTER_CENSORING",
])

export type ModerationStatus = typeof ModerationStatus.Type

export const ProfileType = Schema.Literals(["PERSON", "ORGANIZATION"])
export type ProfileType = typeof ProfileType.Type

export const OrganizationInvitationStatus = Schema.Literals(["PENDING", "ACCEPTED", "EXPIRED"])
export type OrganizationInvitationStatus = typeof OrganizationInvitationStatus.Type

export const OrganizationAccessLevel = Schema.Literals(["MANAGER", "EDITOR", "VIEWER"])
export type OrganizationAccessLevel = typeof OrganizationAccessLevel.Type

// @TODO review organization types
/**
 * What kind of collective an organization is. Shared by organization profiles (groups using the
 * app) and NOTEWORTHY_ENTITY wiki entities (groups documented in the wiki), so an article and the
 * profile its members create classify the group the same way.
 */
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

/** Profiles can't be private */
export const ProfileVisibility = Schema.Literals(["COMMUNITY", "PUBLIC"])
export type ProfileVisibility = typeof ProfileVisibility.Type

export const InformationVisibility = Schema.Literals(["PRIVATE", "COMMUNITY", "PUBLIC"])
export type InformationVisibility = typeof InformationVisibility.Type

/** What a PLACE wiki entity is, as people perceive it: a territory, an ecological region, a landscape. */
export const PlaceKind = Schema.Literals([
  "COUNTRY",
  "STATE", // States, departments, provinces
  "MUNICIPALITY", // Municipalities, counties, partidos
  "LOCALITY", // Veredas, bairros, towns and villages within a municipality
  "BIOME", // Large named regions such as the Cerrado or the Amazon
  "ECOREGION", // Mapped subdivisions of a biome, such as RESOLVE ecoregions
  "ECOSYSTEM", // Páramos, mangroves, dry forests: places people recognize wherever they occur
  "WATERSHED",
  "PROTECTED_AREA",
  "LANDFORM", // Mountains, valleys, plateaus, serras
])

export type PlaceKind = typeof PlaceKind.Type

/** Publications can't be private */
export const PublicationVisibility = Schema.Literals(["COMMUNITY", "PUBLIC"])
export type PublicationVisibility = typeof PublicationVisibility.Type

export const RevisionEvaluation = Schema.Literals(["PENDING", "APPROVED", "REJECTED"])
export type RevisionEvaluation = typeof RevisionEvaluation.Type

/** Inspired by https://schema.org/EventAttendanceModeEnumeration */
export const EventAttendanceMode = Schema.Literals(["IN_PERSON", "VIRTUAL", "MIXED"])
export type EventAttendanceMode = typeof EventAttendanceMode.Type

export const BookmarkState = Schema.Literals([
  "INTERESTED", // ex for plants in the wiki: "Want to plant"
  "ACTIVE", // "Am planting" for plant articles
  "PREVIOUSLY_ACTIVE", // "Have planted" for plant articles
  "INDIFFERENT", // "Not interested"
])

export type BookmarkState = typeof BookmarkState.Type

export const PublicationKind = Schema.Literals(["POST", "EVENT"])
export type PublicationKind = typeof PublicationKind.Type

export const WikiEntityStatus = Schema.Literals(["PENDING_APPROVAL", "PUBLISHED", "ARCHIVED"])
export type WikiEntityStatus = typeof WikiEntityStatus.Type

export const GrammaticalGender = Schema.Literals(["NEUTRAL", "MALE", "FEMALE"])
export type GrammaticalGender = typeof GrammaticalGender.Type

export const TranslationSource = Schema.Literals(["ORIGINAL", "AUTOMATIC", "MANUAL"])
export type TranslationSource = typeof TranslationSource.Type

export const MediaAssetFormat = Schema.Literals(["VIDEO", "AUDIO", "IMAGE"])

export const WikiEntityKind = Schema.Literals([
  "ANIMAL",
  "AUDIOVISUAL_WORK",
  "BOOK",
  "CONCEPT",
  "NOTEWORTHY_ORGANIZATION",
  "NOTEWORTHY_PERSON",
  "PLACE",
  "PLANT",
  "PLANT_CULTIVAR",
  "RESOURCE",
  "TOOL",
  "UNCATEGORIZED",
])

export type WikiEntityKind = typeof WikiEntityKind.Type
