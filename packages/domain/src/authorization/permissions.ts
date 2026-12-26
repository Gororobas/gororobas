/**
 * Permission definitions for platform access control.
 */
import { HashSet, Schema } from "effect"

import type { PlatformAccessLevelOrVisitor } from "../common/enums.js"

export const PlatformPermission = Schema.Literals([
  "people:manage-community-access", // trusting newcomers or blocking members with community access
  "content:moderate", // censoring or reapproving publications, publication comments and media
  "people:manage-moderators",
  "people:manage-admins",
  "revisions:evaluate",
  "publications:read:community",
  "publications:create:personal",
  "profiles:read:community",
  "profiles:read:all",
  "media:create",
  "wiki-entity:create",
  "wiki-entity:revise",
  "publication-comments:create",
  "bookmarks:create",
])

export type PlatformPermission = typeof PlatformPermission.Type

const PLATFORM_PERMISSIONS_BY_ACCESS_LEVEL: Record<
  PlatformAccessLevelOrVisitor,
  HashSet.HashSet<PlatformPermission>
> = {
  ADMIN: HashSet.fromIterable(PlatformPermission.literals),
  BLOCKED: HashSet.empty(),
  MODERATOR: HashSet.fromIterable([
    "content:moderate",
    "people:manage-community-access",
    "revisions:evaluate",
    "publications:create:personal",
    "media:create",
    "publications:read:community",
    "profiles:read:community",
    "wiki-entity:create",
    "wiki-entity:revise",
    "publication-comments:create",
    "bookmarks:create",
  ]),
  NEWCOMER: HashSet.fromIterable(["publications:create:personal", "media:create"]),
  COMMUNITY: HashSet.fromIterable([
    "publications:create:personal",
    "media:create",
    "publications:read:community",
    "profiles:read:community",
    "wiki-entity:create",
    "wiki-entity:revise",
    "publication-comments:create",
    "bookmarks:create",
  ]),
  VISITOR: HashSet.empty(),
}

export function platformPermissionsFor(
  accessLevel: PlatformAccessLevelOrVisitor,
): HashSet.HashSet<PlatformPermission> {
  return PLATFORM_PERMISSIONS_BY_ACCESS_LEVEL[accessLevel]
}
