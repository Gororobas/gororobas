import {
  ArticleIndexItem,
  ArticlePath,
  ArticlePathTarget,
  ArticleRegistryEntry,
  ArticlesByPath,
  ClaimAdded,
  ClaimData,
  ClaimsArticleNotFoundError,
  MediaAssetId,
  NonEmptyTrimmedString,
  PathMatchKind,
  WikiArticleId,
  queryAllClaims,
  queryArticles,
  streamAllClaims,
  streamArticles,
} from "@gororobas/claims-domain"
import {
  Array as EffectArray,
  Context,
  Effect,
  HashMap,
  Layer,
  Option,
  Order,
  Result,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect"
import { JazzBackend } from "jazz-tools/effect/backend"

type ArticlesByPathState = {
  readonly byPath: HashMap.HashMap<string, ArticlePathTarget>
  readonly indexItems: ReadonlyArray<ArticleIndexItem>
}

const slugifyPathSegment = (raw: string): Option.Option<ArticlePath> => {
  const normalized = raw
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")

  return Schema.decodeOption(ArticlePath)(normalized)
}

const registerPathTarget = (
  index: HashMap.HashMap<string, ArticlePathTarget>,
  entry: {
    readonly rawPath: string
    readonly articleId: WikiArticleId
    readonly matchKind: PathMatchKind
  },
): HashMap.HashMap<string, ArticlePathTarget> =>
  Option.match(Schema.decodeOption(ArticlePath)(entry.rawPath.toLowerCase()), {
    onNone: () => index,
    onSome: (path) => {
      if (HashMap.has(index, path)) {
        return index
      }

      return HashMap.set(
        index,
        path,
        ArticlePathTarget.make({
          path,
          articleId: entry.articleId,
          matchKind: entry.matchKind,
        }),
      )
    },
  })

const buildArticlesByPathState = (
  articles: ReadonlyArray<ArticleRegistryEntry>,
  claims: ReadonlyArray<ClaimAdded>,
): ArticlesByPathState => {
  const claimsByArticle = EffectArray.reduce(
    claims,
    HashMap.empty<WikiArticleId, ReadonlyArray<ClaimAdded>>(),
    (map, claim) => {
      const existing = Option.getOrElse(HashMap.get(map, claim.articleId), () => [])

      return HashMap.set(map, claim.articleId, [...existing, claim])
    },
  )

  const initialMap = EffectArray.reduce(
    articles,
    HashMap.empty<string, ArticlePathTarget>(),
    (acc, article) => {
      const withId = registerPathTarget(acc, {
        rawPath: article.articleId,
        articleId: article.articleId,
        matchKind: "ID",
      })

      return Option.match(article.legacyHandle, {
        onNone: () => withId,
        onSome: (handle) =>
          registerPathTarget(withId, {
            rawPath: handle,
            articleId: article.articleId,
            matchKind: "LEGACY_HANDLE",
          }),
      })
    },
  )

  const withAliases = EffectArray.reduce(claims, initialMap, (acc, claim) => {
    if (ClaimData.guards.NAME(claim.data)) {
      return Option.match(slugifyPathSegment(claim.data.value), {
        onNone: () => acc,
        onSome: (slug) =>
          registerPathTarget(acc, {
            rawPath: slug,
            articleId: claim.articleId,
            matchKind: "NAME",
          }),
      })
    }

    if (ClaimData.guards.SCIENTIFIC_NAME(claim.data)) {
      return Option.match(slugifyPathSegment(claim.data.value), {
        onNone: () => acc,
        onSome: (slug) =>
          registerPathTarget(acc, {
            rawPath: slug,
            articleId: claim.articleId,
            matchKind: "SCIENTIFIC_NAME",
          }),
      })
    }

    return acc
  })

  const rawItems: ReadonlyArray<ArticleIndexItem> = EffectArray.map(articles, (article) => {
    const articleClaims = Option.getOrElse(
      HashMap.get(claimsByArticle, article.articleId),
      () => [],
    )

    const ptName = EffectArray.findFirst(
      articleClaims,
      (claim) => ClaimData.guards.NAME(claim.data) && claim.data.language === "pt",
    )

    const anyName = EffectArray.findFirst(articleClaims, (claim) =>
      ClaimData.guards.NAME(claim.data),
    )

    const primaryName: Option.Option<NonEmptyTrimmedString> = Option.flatMap(
      Option.orElse(ptName, () => anyName),
      (claim) =>
        ClaimData.guards.NAME(claim.data) ? Option.some(claim.data.value) : Option.none(),
    )

    const scientificName: Option.Option<NonEmptyTrimmedString> = Option.flatMap(
      EffectArray.findFirst(articleClaims, (claim) => ClaimData.guards.SCIENTIFIC_NAME(claim.data)),
      (claim) =>
        ClaimData.guards.SCIENTIFIC_NAME(claim.data)
          ? Option.some(claim.data.value)
          : Option.none(),
    )

    // The article's main photo is the one its contributors ranked first.
    const thumbnailMediaAssetId: Option.Option<MediaAssetId> = Option.map(
      EffectArray.head(
        EffectArray.sort(
          EffectArray.filterMap(articleClaims, (claim) =>
            ClaimData.guards.PHOTO(claim.data) ? Result.succeed(claim.data) : Result.failVoid,
          ),
          Order.mapInput(
            Order.Number,
            (photo: { readonly orderIndex: number }) => photo.orderIndex,
          ),
        ),
      ),
      (photo) => photo.mediaAssetId,
    )

    return ArticleIndexItem.make({
      article,
      primaryName,
      scientificName,
      thumbnailMediaAssetId,
      claimCount: articleClaims.length,
    })
  })

  const indexItems = EffectArray.sort(
    rawItems,
    Order.mapInput(Order.String, (item: ArticleIndexItem) =>
      Option.getOrElse(item.primaryName, () =>
        Option.getOrElse(item.article.legacyHandle, () => item.article.articleId),
      ).toLowerCase(),
    ),
  )

  return {
    byPath: withAliases,
    indexItems,
  }
}

export class ArticlesByPathService extends Context.Service<
  ArticlesByPathService,
  {
    readonly refresh: Effect.Effect<void>
    readonly snapshot: Effect.Effect<ArticlesByPath>
    readonly listArticles: Effect.Effect<ReadonlyArray<ArticleIndexItem>>
    readonly resolvePath: (
      rawPath: string,
    ) => Effect.Effect<ArticlePathTarget, ClaimsArticleNotFoundError>
  }
>()("claims-server/ArticlesByPathService") {
  static readonly make = Effect.fn("ArticlesByPathService.make")(function* () {
    const jazzBackend = yield* JazzBackend

    const stateRef = yield* SubscriptionRef.make<ArticlesByPathState>({
      byPath: HashMap.empty(),
      indexItems: [],
    })

    const refresh = Effect.gen(function* () {
      const authorityDb = yield* jazzBackend.authority
      const articlesOutcome = yield* Effect.result(queryArticles(authorityDb))
      const claimsOutcome = yield* Effect.result(queryAllClaims(authorityDb))

      if (Result.isSuccess(articlesOutcome) && Result.isSuccess(claimsOutcome)) {
        const next = buildArticlesByPathState(articlesOutcome.success, claimsOutcome.success)
        yield* SubscriptionRef.set(stateRef, next)
      }
    }).pipe(Effect.withSpan("ArticlesByPathService.refresh"))

    yield* refresh

    const authorityDb = yield* jazzBackend.authority

    yield* Effect.forkScoped(
      Stream.zipLatest(streamArticles(authorityDb), streamAllClaims(authorityDb)).pipe(
        Stream.runForEach(([articles, claims]) =>
          SubscriptionRef.set(stateRef, buildArticlesByPathState(articles, claims)),
        ),
        Effect.result,
      ),
    )

    const snapshot = Effect.gen(function* () {
      const state = yield* SubscriptionRef.get(stateRef)

      return ArticlesByPath.make({
        entries: EffectArray.fromIterable(HashMap.values(state.byPath)),
      })
    }).pipe(Effect.withSpan("ArticlesByPathService.snapshot"))

    const listArticles = Effect.gen(function* () {
      yield* refresh
      const state = yield* SubscriptionRef.get(stateRef)

      return state.indexItems
    }).pipe(Effect.withSpan("ArticlesByPathService.listArticles"))

    const resolvePath = Effect.fn("ArticlesByPathService.resolvePath")(function* (rawPath: string) {
      yield* refresh
      const state = yield* SubscriptionRef.get(stateRef)
      const direct = HashMap.get(state.byPath, rawPath.toLowerCase())

      const matched = Option.orElse(direct, () =>
        Option.flatMap(slugifyPathSegment(rawPath), (slug) => HashMap.get(state.byPath, slug)),
      )

      if (Option.isNone(matched)) {
        const pathOrId = yield* Schema.decodeEffect(NonEmptyTrimmedString)(
          rawPath || "unknown",
        ).pipe(Effect.orDie)

        return yield* new ClaimsArticleNotFoundError({ pathOrId })
      }

      return matched.value
    })

    return {
      refresh,
      snapshot,
      listArticles,
      resolvePath,
    }
  })

  static readonly layer = Layer.effect(this, this.make())
}
