import { Layer } from "effect"
import { WorkflowEngine } from "effect/workflow"

import { AuthService } from "./auth/auth-service.js"
import { SessionStoreService } from "./auth/session-store-service.js"
import { ClaimsWriteService } from "./claims/claims-write-service.js"
import { ExternalDataService } from "./external-data/external-data-service.js"
import { SyntropediaCatalogService } from "./external-data/syntropedia-catalog-service.js"
import { ExternalDataWorkflowLayer } from "./external-data/workflow.js"
import { ArticlesByPathService } from "./lenses/articles-by-path-service.js"
import { ExternalIdsService } from "./lenses/external-ids-service.js"

const CatalogAndLensesLive = Layer.mergeAll(
  AuthService.layer,
  ClaimsWriteService.layer,
  ArticlesByPathService.layer,
  ExternalIdsService.layer,
  SyntropediaCatalogService.layer,
).pipe(Layer.provideMerge(SessionStoreService.layer))

const ExternalDataLayerLive = Layer.provideMerge(ExternalDataService.layer, CatalogAndLensesLive)

const WorkflowLive = Layer.provideMerge(ExternalDataWorkflowLayer, [
  ExternalDataLayerLive,
  WorkflowEngine.layerMemory,
])

export const ClaimsServerAppServicesLive = Layer.mergeAll(WorkflowLive, WorkflowEngine.layerMemory)
