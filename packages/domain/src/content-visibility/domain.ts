/**
 * Who can see a publication, and the media and comments that follow it.
 *
 * `canViewContent` is the rule. The server's `visibleTo` SQL fragment applies the same rule inside
 * queries, so searches can filter and paginate in the database; a property test checks that the
 * two agree.
 */
import { Schema } from "effect"

import { type Session } from "../authorization/session.js"
import {
  ModerationStatus,
  PlatformAccessLevel,
  PublicationVisibility,
  TrustedAccessLevel,
} from "../common/enums.js"
import { PersonId } from "../common/ids.js"

/** A person owner carries their access level: newcomers' content waits for their approval. */
export const ContentOwner = Schema.Struct({
  id: PersonId,
  accessLevel: PlatformAccessLevel,
})
export type ContentOwner = typeof ContentOwner.Type

export const ViewableContent = Schema.Struct({
  owner: ContentOwner,
  visibility: PublicationVisibility,
  moderationStatus: ModerationStatus,
})

export type ViewableContent = typeof ViewableContent.Type

/**
 * - Censored content is hidden from everyone but its author.
 * - Newcomers' content is only visible to them and to moderators until they're approved, and
 *   blocked people's once they're blocked.
 * - Otherwise, public content is visible to anyone, and community content to people with community
 *   access.
 */
export const canViewContent = (session: Session, content: ViewableContent): boolean => {
  const { owner } = content
  const account = session.type === "ACCOUNT" ? session : undefined
  const isOwner = owner.id === account?.personId

  if (content.moderationStatus === "CENSORED") return isOwner

  if (owner.accessLevel === "NEWCOMER" || owner.accessLevel === "BLOCKED") {
    return isOwner || account?.accessLevel === "ADMIN" || account?.accessLevel === "MODERATOR"
  }

  return (
    isOwner ||
    content.visibility === "PUBLIC" ||
    (content.visibility === "COMMUNITY" && Schema.is(TrustedAccessLevel)(account?.accessLevel))
  )
}
