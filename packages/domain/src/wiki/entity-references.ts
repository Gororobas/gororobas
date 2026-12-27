import { Schema } from "effect"

import { WikiEntityKind } from "../common/enums.js"
import { ProfileId, WikiEntityId } from "../common/ids.js"
import { NonEmptyTrimmedString } from "../common/primitives.js"

declare module "effect/Schema" {
  namespace Annotations {
    interface Annotations {
      /** Marks a schema as a reference to a wiki entity, and which kinds it may point at. */
      readonly wikiEntityReferenceKinds?: ReadonlyArray<WikiEntityKind> | undefined
    }
  }
}

/**
 * An ID's kind brand says the entity was checked to be of that kind: UUIDs don't carry their kind.
 */
export const WikiEntityIdByKind = {
  ANIMAL: WikiEntityId.pipe(Schema.brand("WikiAnimalId")),
  AUDIOVISUAL_WORK: WikiEntityId.pipe(Schema.brand("WikiAudiovisualWorkId")),
  BOOK: WikiEntityId.pipe(Schema.brand("WikiBookId")),
  CONCEPT: WikiEntityId.pipe(Schema.brand("WikiConceptId")),
  NOTEWORTHY_ORGANIZATION: WikiEntityId.pipe(Schema.brand("WikiNoteworthyOrganizationId")),
  NOTEWORTHY_PERSON: WikiEntityId.pipe(Schema.brand("WikiNoteworthyPersonId")),
  PLACE: WikiEntityId.pipe(Schema.brand("WikiPlaceId")),
  PLANT: WikiEntityId.pipe(Schema.brand("WikiPlantId")),
  PLANT_CULTIVAR: WikiEntityId.pipe(Schema.brand("WikiPlantCultivarId")),
  RESOURCE: WikiEntityId.pipe(Schema.brand("WikiResourceId")),
  TOOL: WikiEntityId.pipe(Schema.brand("WikiToolId")),
  UNCATEGORIZED: WikiEntityId.pipe(Schema.brand("WikiUncategorizedId")),
} satisfies Record<WikiEntityKind, Schema.Codec<WikiEntityId, string>>

/** `WikiEntityIdOf<"PLANT" | "PLANT_CULTIVAR">` accepts the ID of either kind. */
export type WikiEntityIdOf<Kind extends WikiEntityKind> = (typeof WikiEntityIdByKind)[Kind]["Type"]

/**
 * A claim's pointer to a wiki entity of one of `kinds`. The kinds are kept as an annotation, so
 * `collectEntityReferences` finds every reference in a claim and the kinds can be checked where
 * claims are written.
 */
export function WikiEntityReference<
  const Kinds extends readonly [WikiEntityKind, ...WikiEntityKind[]],
>(kinds: Kinds) {
  return Schema.Union(
    kinds.map(
      (kind: Kinds[number]): (typeof WikiEntityIdByKind)[Kinds[number]] => WikiEntityIdByKind[kind],
    ),
  ).annotate({
    wikiEntityReferenceKinds: kinds,
  })
}

/** For values people may give as plain text before the entity exists in the wiki. */
export function TextOrWikiEntityReference<
  const Kinds extends readonly [WikiEntityKind, ...WikiEntityKind[]],
>(kinds: Kinds) {
  return Schema.TaggedUnion({
    FREE_TEXT: { value: NonEmptyTrimmedString },
    WIKI_ENTITY_REFERENCE: { entityId: WikiEntityReference(kinds) },
  })
}

/** A pointer to someone on the platform, person or organization. */
export const ProfileReference = Schema.TaggedStruct("PROFILE_REFERENCE", { profileId: ProfileId })

/** For naming someone or something that may be on the platform, in the wiki, or in neither. */
export function TextOrWikiEntityOrProfileReference<
  const Kinds extends readonly [WikiEntityKind, ...WikiEntityKind[]],
>(kinds: Kinds) {
  const { cases } = TextOrWikiEntityReference(kinds)

  return Schema.Union([cases.FREE_TEXT, cases.WIKI_ENTITY_REFERENCE, ProfileReference]).pipe(
    Schema.toTaggedUnion("_tag"),
  )
}
