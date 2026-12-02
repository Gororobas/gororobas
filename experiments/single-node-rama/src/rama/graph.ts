import { Effect } from "effect"

import type { DepotRef } from "./depot.js"
import { GraphValidationError } from "./errors.js"
import type { PStateRef } from "./pstate.js"
import type { WorkflowTaskRef } from "./workflow-task.js"

export type StageKind = "fold" | "view"

export interface TopologyGraphSpec {
  readonly depotNames: readonly string[]
  readonly pstateNames: readonly string[]
  readonly stages: readonly {
    readonly id: string
    readonly kind: StageKind
    readonly version: string
    readonly inputDepots: readonly string[]
    readonly inputPStates: readonly string[]
    readonly outputPStates: readonly string[]
    readonly workflows: readonly string[]
  }[]
  readonly workflowTasks: readonly {
    readonly name: string
    readonly readPStates: readonly string[]
    readonly emitDepots: readonly string[]
  }[]
  readonly guardedCommands: readonly {
    readonly name: string
    readonly readPStates: readonly string[]
    readonly emitDepots: readonly string[]
  }[]
  readonly queryTopologies: readonly {
    readonly name: string
    readonly readPStates: readonly string[]
  }[]
}

export interface ValidatedTopologyGraph {
  readonly topologicalOrder: readonly string[]
  readonly pstateOwner: ReadonlyMap<string, string>
  readonly depotSubscribers: ReadonlyMap<string, readonly string[]>
  readonly pstateSubscribers: ReadonlyMap<string, readonly string[]>
  readonly downstreamStages: ReadonlyMap<string, readonly string[]>
  /** Returns `stageIds` plus every transitive downstream stage in valid topological order. */
  readonly downstreamClosure: (stageIds: readonly string[]) => readonly string[]
}

/**
 * Validates the module's dataflow graph:
 * - Dataflow edges (Depot -> Stage, PState -> Stage, Stage -> PState) MUST form a strict DAG.
 * - Pure `"view"` stages MUST NOT declare `inputDepots` (they recompute directly from committed
 *   PStates with zero depot replay!).
 * - Async workflow & guarded-command outgoing edges (Task/Command -> Depot) are excluded from
 *   cycle detection because they append future asynchronous events rather than running inline.
 * - Single-writer Rama ownership: each PState has at most one owning stage.
 */
export function validateTopologyGraph(
  spec: TopologyGraphSpec,
): Effect.Effect<ValidatedTopologyGraph, GraphValidationError> {
  const errors: string[] = []
  const depots = new Set(spec.depotNames)
  const pstates = new Set(spec.pstateNames)
  const workflows = new Set(spec.workflowTasks.map((wf) => wf.name))

  if (depots.size !== spec.depotNames.length) {
    errors.push("Depot names must be unique.")
  }
  if (pstates.size !== spec.pstateNames.length) {
    errors.push("PState names must be unique.")
  }
  if (workflows.size !== spec.workflowTasks.length) {
    errors.push("Workflow task names must be unique.")
  }

  const stageIds = new Set<string>()
  const pstateOwner = new Map<string, string>()
  const depotSubscribers = new Map<string, string[]>()
  const pstateSubscribers = new Map<string, string[]>()

  for (const stage of spec.stages) {
    if (stageIds.has(stage.id)) {
      errors.push(`Duplicate stage ID: ${stage.id}`)
    }
    stageIds.add(stage.id)

    if (stage.kind === "view" && stage.inputDepots.length > 0) {
      errors.push(
        `Pure view stage "${stage.id}" cannot declare inputDepots (${stage.inputDepots.join(", ")}). Use kind: "fold" for depot-consuming stages.`,
      )
    }

    for (const depotName of stage.inputDepots) {
      if (!depots.has(depotName)) {
        errors.push(`Stage "${stage.id}" references unknown depot "${depotName}".`)
      } else {
        depotSubscribers.set(depotName, [...(depotSubscribers.get(depotName) ?? []), stage.id])
      }
    }

    for (const pstateName of stage.inputPStates) {
      if (!pstates.has(pstateName)) {
        errors.push(`Stage "${stage.id}" reads unknown PState "${pstateName}".`)
      } else {
        pstateSubscribers.set(pstateName, [...(pstateSubscribers.get(pstateName) ?? []), stage.id])
      }
    }

    for (const pstateName of stage.outputPStates) {
      if (!pstates.has(pstateName)) {
        errors.push(`Stage "${stage.id}" writes unknown PState "${pstateName}".`)
        continue
      }
      const existingOwner = pstateOwner.get(pstateName)
      if (existingOwner !== undefined && existingOwner !== stage.id) {
        errors.push(
          `PState "${pstateName}" has multiple writers ("${existingOwner}" and "${stage.id}"). Each PState must have a single owning stage.`,
        )
      }
      pstateOwner.set(pstateName, stage.id)
    }

    for (const wfName of stage.workflows) {
      if (!workflows.has(wfName)) {
        errors.push(`Stage "${stage.id}" references unknown workflow task "${wfName}".`)
      }
    }
  }

  for (const wf of spec.workflowTasks) {
    for (const pstateName of wf.readPStates) {
      if (!pstates.has(pstateName)) {
        errors.push(`Workflow task "${wf.name}" reads unknown PState "${pstateName}".`)
      }
    }
    for (const depotName of wf.emitDepots) {
      if (!depots.has(depotName)) {
        errors.push(`Workflow task "${wf.name}" emits to unknown depot "${depotName}".`)
      }
    }
  }

  for (const command of spec.guardedCommands) {
    for (const pstateName of command.readPStates) {
      if (!pstates.has(pstateName)) {
        errors.push(`Guarded command "${command.name}" reads unknown PState "${pstateName}".`)
      }
    }
    for (const depotName of command.emitDepots) {
      if (!depots.has(depotName)) {
        errors.push(`Guarded command "${command.name}" emits to unknown depot "${depotName}".`)
      }
    }
  }

  for (const query of spec.queryTopologies) {
    for (const pstateName of query.readPStates) {
      if (!pstates.has(pstateName)) {
        errors.push(`Query topology "${query.name}" reads unknown PState "${pstateName}".`)
      }
    }
  }

  // Kahn's topological sort over stage -> stage dependencies induced by PStates.
  const outgoing = new Map<string, Set<string>>()
  const inDegree = new Map<string, number>()

  for (const stage of spec.stages) {
    outgoing.set(stage.id, new Set())
    inDegree.set(stage.id, 0)
  }

  for (const stage of spec.stages) {
    for (const inputPState of stage.inputPStates) {
      const producerId = pstateOwner.get(inputPState)
      if (producerId === undefined || producerId === stage.id) continue
      const targets = outgoing.get(producerId)
      if (targets !== undefined && !targets.has(stage.id)) {
        targets.add(stage.id)
        inDegree.set(stage.id, (inDegree.get(stage.id) ?? 0) + 1)
      }
    }
  }

  const queue: string[] = []
  for (const stage of spec.stages) {
    if ((inDegree.get(stage.id) ?? 0) === 0) {
      queue.push(stage.id)
    }
  }

  const topologicalOrder: string[] = []
  for (let index = 0; index < queue.length; index++) {
    const current = queue[index]
    if (current === undefined) continue
    topologicalOrder.push(current)
    for (const next of outgoing.get(current) ?? []) {
      const remaining = (inDegree.get(next) ?? 0) - 1
      inDegree.set(next, remaining)
      if (remaining === 0) queue.push(next)
    }
  }

  if (topologicalOrder.length !== spec.stages.length) {
    errors.push("Dataflow graph contains a cycle across stages and PStates.")
  }

  if (errors.length > 0) {
    return Effect.fail(new GraphValidationError({ errors }))
  }

  const downstreamStages = new Map<string, readonly string[]>()
  for (const [id, set] of outgoing) {
    downstreamStages.set(id, [...set])
  }

  const downstreamClosure = (seeds: readonly string[]): readonly string[] => {
    const visited = new Set<string>()
    const stack = [...seeds]
    while (stack.length > 0) {
      const curr = stack.pop()!
      if (visited.has(curr) || !stageIds.has(curr)) continue
      visited.add(curr)
      for (const next of outgoing.get(curr) ?? []) {
        if (!visited.has(next)) stack.push(next)
      }
    }
    return topologicalOrder.filter((id) => visited.has(id))
  }

  return Effect.succeed({
    topologicalOrder,
    pstateOwner,
    depotSubscribers,
    pstateSubscribers,
    downstreamStages,
    downstreamClosure,
  })
}

// ─── Introspection Manifest (Bridge to apps/wiki-explorations Canvas) ─────────

export interface ManifestNode {
  readonly id: string
  readonly title: string
  readonly kind: "event" | "property" | "transformation" | "trigger" | "query"
  readonly stageKind?: StageKind
  readonly pstateKind?: PStateRef["kind"]
  readonly visibility?: "public" | "internal"
  readonly version?: string | number
  readonly description?: string
}

export interface ManifestEdge {
  readonly source: string
  readonly target: string
  readonly kind: "dataflow" | "async_workflow" | "guarded_command" | "query_read"
}

export interface ModuleManifest {
  readonly moduleName: string
  readonly topologyName: string
  readonly nodes: readonly ManifestNode[]
  readonly edges: readonly ManifestEdge[]
  readonly topologicalOrder: readonly string[]
}

export function buildModuleManifest(input: {
  readonly moduleName: string
  readonly topologyName: string
  readonly depots: readonly DepotRef[]
  readonly pstates: readonly PStateRef[]
  readonly stages: readonly {
    readonly id: string
    readonly kind: StageKind
    readonly version: string
    readonly description?: string
    readonly inputDepots: readonly DepotRef[]
    readonly inputPStates: readonly PStateRef[]
    readonly outputPStates: readonly PStateRef[]
    readonly workflows: readonly WorkflowTaskRef[]
  }[]
  readonly workflowTasks: readonly WorkflowTaskRef[]
  readonly guardedCommands: readonly {
    readonly name: string
    readonly description?: string
    readonly readPStates: readonly PStateRef[]
    readonly emitDepots: readonly DepotRef[]
  }[]
  readonly queryTopologies: readonly {
    readonly name: string
    readonly description?: string
    readonly readPStates: readonly PStateRef[]
  }[]
  readonly graph: ValidatedTopologyGraph
}): ModuleManifest {
  const nodes: ManifestNode[] = []
  const edges: ManifestEdge[] = []

  for (const depot of input.depots) {
    nodes.push({
      id: `depot:${depot.name}`,
      title: depot.name,
      kind: "event",
      version: depot.currentVersion,
      ...(depot.description !== undefined ? { description: depot.description } : {}),
    })
  }

  for (const pstate of input.pstates) {
    nodes.push({
      id: `pstate:${pstate.name}`,
      title: pstate.name,
      kind: "property",
      pstateKind: pstate.kind,
      visibility: pstate.visibility,
      ...(pstate.description !== undefined ? { description: pstate.description } : {}),
    })
  }

  for (const stage of input.stages) {
    nodes.push({
      id: `stage:${stage.id}`,
      title: stage.id,
      kind: "transformation",
      stageKind: stage.kind,
      version: stage.version,
      ...(stage.description !== undefined ? { description: stage.description } : {}),
    })
    for (const d of stage.inputDepots) {
      edges.push({ source: `depot:${d.name}`, target: `stage:${stage.id}`, kind: "dataflow" })
    }
    for (const p of stage.inputPStates) {
      edges.push({ source: `pstate:${p.name}`, target: `stage:${stage.id}`, kind: "dataflow" })
    }
    for (const p of stage.outputPStates) {
      edges.push({ source: `stage:${stage.id}`, target: `pstate:${p.name}`, kind: "dataflow" })
    }
    for (const wf of stage.workflows) {
      edges.push({ source: `stage:${stage.id}`, target: `workflow:${wf.name}`, kind: "async_workflow" })
    }
  }

  for (const wf of input.workflowTasks) {
    nodes.push({
      id: `workflow:${wf.name}`,
      title: wf.name,
      kind: "trigger",
      ...(wf.description !== undefined ? { description: wf.description } : {}),
    })
    for (const p of wf.readPStates) {
      edges.push({ source: `pstate:${p.name}`, target: `workflow:${wf.name}`, kind: "async_workflow" })
    }
    for (const d of wf.emitDepots) {
      edges.push({ source: `workflow:${wf.name}`, target: `depot:${d.name}`, kind: "async_workflow" })
    }
  }

  for (const cmd of input.guardedCommands) {
    nodes.push({
      id: `command:${cmd.name}`,
      title: cmd.name,
      kind: "trigger",
      ...(cmd.description !== undefined ? { description: cmd.description } : {}),
    })
    for (const p of cmd.readPStates) {
      edges.push({ source: `pstate:${p.name}`, target: `command:${cmd.name}`, kind: "guarded_command" })
    }
    for (const d of cmd.emitDepots) {
      edges.push({ source: `command:${cmd.name}`, target: `depot:${d.name}`, kind: "guarded_command" })
    }
  }

  for (const query of input.queryTopologies) {
    nodes.push({
      id: `query:${query.name}`,
      title: query.name,
      kind: "query",
      ...(query.description !== undefined ? { description: query.description } : {}),
    })
    for (const p of query.readPStates) {
      edges.push({ source: `pstate:${p.name}`, target: `query:${query.name}`, kind: "query_read" })
    }
  }

  return {
    moduleName: input.moduleName,
    topologyName: input.topologyName,
    nodes,
    edges,
    topologicalOrder: input.graph.topologicalOrder,
  }
}
