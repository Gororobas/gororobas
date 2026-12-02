import { Effect, Option } from "effect"

import {
  type DepotOffset,
  type RamaRuntimeService,
  type TableQueryOptions,
  defineQueryTopology,
  defineSlice,
} from "../../rama/index.js"
import { isContextVisibleToViewer, rankHeightsByReaderAffinity } from "../logic/affinity.js"
import { WikiPStates } from "../pstates.js"
import type {
  ArticleId,
  PersonId,
  PersonStanding,
  ProfileContextId,
  ResolvedContextDimensions,
} from "../schemas.js"

// ─── First-Class Registered Query Topologies (Single-Snapshot Reads) ──────────

export const GetStandingQuery = defineQueryTopology({
  name: "GetStanding",
  description: "Reads a person's current standing (defaults to UNVOUCHED).",
  readPStates: [WikiPStates.StandingByPersonId],
  run: ({ input, read }: { readonly input: PersonId; readonly read: any }) =>
    (read(WikiPStates.StandingByPersonId, input) as Effect.Effect<Option.Option<PersonStanding>, any>).pipe(
      Effect.map((opt) =>
        Option.getOrElse(opt, (): PersonStanding => ({ _tag: "UNVOUCHED" })),
      ),
    ),
})

export const GetArticleDocumentQuery = defineQueryTopology({
  name: "GetArticleDocument",
  description: "Reads the assembled public ArticleDocument.",
  readPStates: [WikiPStates.ArticleDocument],
  run: ({ input, read }: { readonly input: ArticleId; readonly read: any }) =>
    read(WikiPStates.ArticleDocument, input) as Effect.Effect<
      Option.Option<typeof WikiPStates.ArticleDocument.valueSchema.Type>,
      any
    >,
})

export const GetArticleHeightQuery = defineQueryTopology({
  name: "GetArticleHeight",
  description: "Reads the summarized height range & contributing sources for an article.",
  readPStates: [WikiPStates.HeightSummariesByArticleId],
  run: ({ input, read }: { readonly input: ArticleId; readonly read: any }) =>
    read(WikiPStates.HeightSummariesByArticleId, input) as Effect.Effect<
      Option.Option<typeof WikiPStates.HeightSummariesByArticleId.valueSchema.Type>,
      any
    >,
})

export interface ArticleHeightsForReaderInput {
  readonly articleId: ArticleId
  readonly readerProfileContextId?: ProfileContextId
  readonly viewerPersonId?: PersonId
}

/**
 * Single-snapshot privacy-preserving affinity query:
 * - Reads ONLY the specific `ProfileContextId`s referenced by this article's height claims
 *   (no more `readAll(ContextDimensionsById)` per page view!).
 * - Enforces `isContextVisibleToViewer` so `PRIVATE` contexts NEVER leak location/elevation
 *   explanations to other readers!
 */
export const GetArticleHeightsForReaderQuery = defineQueryTopology({
  name: "GetArticleHeightsForReader",
  description:
    "Point-reads HeightSummariesByArticleId + referenced ContextDimensionsById, enforcing PRIVATE visibility.",
  readPStates: [WikiPStates.HeightSummariesByArticleId, WikiPStates.ContextDimensionsById],
  run: ({
    input,
    read,
  }: {
    readonly input: ArticleHeightsForReaderInput
    readonly read: any
  }) =>
    Effect.gen(function* () {
      const summaryOpt = (yield* read(
        WikiPStates.HeightSummariesByArticleId,
        input.articleId,
      )) as Option.Option<typeof WikiPStates.HeightSummariesByArticleId.valueSchema.Type>
      if (Option.isNone(summaryOpt)) return Option.none()

      const neededContextIds = new Set<ProfileContextId>()
      if (input.readerProfileContextId !== undefined) {
        neededContextIds.add(input.readerProfileContextId)
      }
      for (const src of summaryOpt.value.sources) {
        if (src.context?._tag === "PROFILE_CONTEXT") {
          neededContextIds.add(src.context.profileContextId)
        }
      }

      const loadedContexts = new Map<string, ResolvedContextDimensions>()
      for (const ctxId of neededContextIds) {
        const ctxOpt = (yield* read(
          WikiPStates.ContextDimensionsById,
          ctxId,
        )) as Option.Option<ResolvedContextDimensions>
        if (Option.isSome(ctxOpt)) {
          loadedContexts.set(ctxId, ctxOpt.value)
        }
      }

      const readerContext =
        input.readerProfileContextId !== undefined
          ? loadedContexts.get(input.readerProfileContextId)
          : undefined
      const readerDims =
        readerContext !== undefined &&
        isContextVisibleToViewer(readerContext, input.viewerPersonId)
          ? readerContext.dimensions
          : []

      const rankedContributions = rankHeightsByReaderAffinity(
        summaryOpt.value.sources,
        readerDims,
        loadedContexts,
        input.viewerPersonId,
      )

      return Option.some({
        summary: summaryOpt.value,
        rankedContributions,
      })
    }) as Effect.Effect<
      Option.Option<{
        readonly summary: typeof WikiPStates.HeightSummariesByArticleId.valueSchema.Type
        readonly rankedContributions: ReturnType<typeof rankHeightsByReaderAffinity>
      }>,
      | import("../../rama/index.js").OwnershipViolationError
      | import("../../rama/index.js").StorageFaultError
      | import("../../rama/index.js").CodecError
    >,
})

export const GetModerationQueueQuery = defineQueryTopology({
  name: "GetModerationQueue",
  description: "Paginated, priority-ordered, category-filterable SQL query over ModerationQueue.",
  readPStates: [WikiPStates.ModerationQueue],
  run: ({
    input,
    queryTable,
  }: {
    readonly input: TableQueryOptions | undefined
    readonly queryTable: any
  }) =>
    queryTable(WikiPStates.ModerationQueue, input) as Effect.Effect<
      readonly (typeof WikiPStates.ModerationQueue.valueSchema.Type)[],
      any
    >,
})

export const WikiQueries = {
  GetStanding: GetStandingQuery,
  GetArticleDocument: GetArticleDocumentQuery,
  GetArticleHeight: GetArticleHeightQuery,
  GetArticleHeightsForReader: GetArticleHeightsForReaderQuery,
  GetModerationQueue: GetModerationQueueQuery,
} as const

export const WikiQueriesSlice = defineSlice({
  name: "wiki-queries",
  queryTopologies: Object.values(WikiQueries),
})

/** Convenience typed facade delegating to first-class registered QueryTopologies on `RamaRuntime`. */
export function makeWikiQueries(runtime: RamaRuntimeService) {
  return {
    getStanding: (personId: PersonId, minOffset?: DepotOffset) =>
      runtime.query(
        WikiQueries.GetStanding,
        personId,
        minOffset === undefined ? undefined : { minOffset },
      ),
    getArticleDocument: (articleId: ArticleId, minOffset?: DepotOffset) =>
      runtime.query(
        WikiQueries.GetArticleDocument,
        articleId,
        minOffset === undefined ? undefined : { minOffset },
      ),
    getArticleHeight: (articleId: ArticleId, minOffset?: DepotOffset) =>
      runtime.query(
        WikiQueries.GetArticleHeight,
        articleId,
        minOffset === undefined ? undefined : { minOffset },
      ),
    getArticleHeightsForReader: (
      input: ArticleHeightsForReaderInput & { readonly minOffset?: DepotOffset },
    ) =>
      runtime.query(
        WikiQueries.GetArticleHeightsForReader,
        {
          articleId: input.articleId,
          ...(input.readerProfileContextId !== undefined
            ? { readerProfileContextId: input.readerProfileContextId }
            : {}),
          ...(input.viewerPersonId !== undefined ? { viewerPersonId: input.viewerPersonId } : {}),
        },
        input.minOffset === undefined ? undefined : { minOffset: input.minOffset },
      ),
    getModerationQueue: (
      options?: TableQueryOptions & { readonly minOffset?: DepotOffset },
    ) =>
      runtime.query(
        WikiQueries.GetModerationQueue,
        options,
        options?.minOffset === undefined ? undefined : { minOffset: options.minOffset },
      ),
  }
}
