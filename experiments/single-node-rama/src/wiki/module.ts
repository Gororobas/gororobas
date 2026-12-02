import { composeModule } from "../rama/index.js"
import { WikiQueriesSlice } from "./queries/wiki-queries.js"
import { ArticleDocumentSlice } from "./slices/article-document.slice.js"
import { ClaimVisibilitySlice } from "./slices/claim-visibility.slice.js"
import { ContextsSlice } from "./slices/contexts.slice.js"
import { ExternalIdsSlice } from "./slices/external-ids.slice.js"
import { GbifTaxonomySlice } from "./slices/gbif-taxonomy.slice.js"
import { HeightsSlice } from "./slices/heights.slice.js"
import { ModerationQueueSlice } from "./slices/moderation-queue.slice.js"
import { NamesSlice } from "./slices/names.slice.js"
import { StandingSlice, VouchForPersonCommand } from "./slices/standing.slice.js"
import { VoucherRecordsSlice } from "./slices/voucher-records.slice.js"
import { WikiWorkflowTasks } from "./workflows.js"

/**
 * The complete Gororobas Wiki Projections Single-Node Rama Module,
 * composed declaratively from 11 cohesive vertical slices (~45 LOC!).
 *
 * Notice that `ExternalDataProviders` is injected via Effect Layers (`WikiWorkflowsLive`),
 * so `WikiModuleEffect` is a pure constant with zero closure arguments!
 */
export const WikiModuleEffect = composeModule({
  name: "gororobas-wiki-projections",
  topologyName: "gororobas-wiki",
  slices: [
    StandingSlice,
    ClaimVisibilitySlice,
    VoucherRecordsSlice,
    ContextsSlice,
    ExternalIdsSlice,
    GbifTaxonomySlice,
    NamesSlice,
    HeightsSlice,
    ModerationQueueSlice,
    ArticleDocumentSlice,
    WikiQueriesSlice,
  ],
})

export const WikiCommands = {
  VouchForPerson: VouchForPersonCommand,
} as const

export { WikiWorkflowTasks }
