import { Effect } from "effect"

import {
  allow,
  assertNonBlockedPerson,
  authenticatedPolicy,
  deny,
  policy,
} from "../authorization/policy.js"
import { canViewContent, type ViewableContent } from "../content-visibility/domain.js"
import type { CorePublicationMetadata } from "./domain.js"

const isPublicationOwner = (publication: Pick<CorePublicationMetadata, "ownerProfileId">) =>
  authenticatedPolicy((session) =>
    publication.ownerProfileId === session.personId ? allow(session) : deny(),
  )

/** Blocked people can't rewrite what they published, though they can still delete it. */
const canEdit = (publication: Pick<CorePublicationMetadata, "ownerProfileId">) =>
  assertNonBlockedPerson.pipe(Effect.flatMap(() => isPublicationOwner(publication)))

export const publicationsPolicies = {
  canCreate: (publication: Pick<CorePublicationMetadata, "ownerProfileId">) =>
    assertNonBlockedPerson.pipe(Effect.flatMap(() => isPublicationOwner(publication))),

  canEdit,

  canDelete: (publication: Pick<CorePublicationMetadata, "ownerProfileId">) =>
    isPublicationOwner(publication),

  /** See `canViewContent`. */
  canView: (content: ViewableContent) =>
    policy((session) => (canViewContent(session, content) ? allow(session) : deny())),

  canViewHistory: policy(allow),
  canViewContributors: policy(allow),
}
