import { schema as s } from "jazz-tools"

export const schema = s.defineSchema({
  articles: s.table({
    articleId: s.string(),
    kind: s.string(),
    legacyHandle: s.string().optional(),
    createdAtMs: s.float(),
  }),

  profiles: s.table({
    profileId: s.string(),
    handle: s.string(),
    name: s.string(),
    bio: s.string().optional(),
    location: s.string().optional(),
    photoAssetId: s.string().optional(),
  }),

  claimEvents: s
    .table({
      claimId: s.string(),
      articleId: s.string(),
      claimType: s.string(),
      authorProfileId: s.string().optional(),
      claimedAtMs: s.float(),
      contextJson: s.json().optional(),
      note: s.string().optional(),
      dataJson: s.json(),
    })
    .compositeIndex(["articleId", "$createdAt"]),

  externalDataObservations: s
    .table({
      observationId: s.string(),
      articleId: s.string(),
      provider: s.string(),
      entityObservedId: s.string(),
      observedAtMs: s.float(),
      outcomeJson: s.json(),
    })
    .compositeIndex(["entityObservedId", "$createdAt"])
    .compositeIndex(["articleId", "$createdAt"]),
})

export const permissions = schema.definePermissions({
  articles: {
    read: true,
  },
  profiles: {
    read: true,
  },
  claimEvents: {
    read: true,
  },
  externalDataObservations: {
    read: true,
  },
})
