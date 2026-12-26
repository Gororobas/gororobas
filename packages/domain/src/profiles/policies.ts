import {
  allow,
  and,
  authenticatedPolicy,
  deny,
  or,
  platformPermission,
  policy,
} from "../authorization/policy.js"
import { ProfileRow } from "./domain.js"

const isProfileOwner = (profile: Pick<ProfileRow, "id">) =>
  authenticatedPolicy((session) => (profile.id === session.personId ? allow(session) : deny()))

export const profilePolicies = {
  canRead: (profile: Pick<ProfileRow, "visibility">) =>
    or(
      platformPermission("profiles:read:all"),
      policy((session) => (profile.visibility === "PUBLIC" ? allow(session) : deny())),
      and(
        platformPermission("profiles:read:community"),
        policy((session) => (profile.visibility === "COMMUNITY" ? allow(session) : deny())),
      ),
    ),
  /** Its owner always sees what they saved; others as `bookmarksVisibility` allows. */
  canReadBookmarks: (profile: Pick<ProfileRow, "id" | "bookmarksVisibility">) =>
    or(
      isProfileOwner(profile),
      policy((session) => (profile.bookmarksVisibility === "PUBLIC" ? allow(session) : deny())),
      and(
        platformPermission("profiles:read:community"),
        policy((session) =>
          profile.bookmarksVisibility === "COMMUNITY" ? allow(session) : deny(),
        ),
      ),
    ),
  canEdit: (profile: ProfileRow) => isProfileOwner(profile),
}
