import { Effect } from "effect"

import { GraphValidationError } from "./errors.js"

export interface TopologyGraphSpec {
  readonly depotNames: readonly string[]
  readonly pstateNames: readonly string[]
  readonly transformations: readonly {
    readonly id: string
    readonly inputDepots: readonly string[]
    readonly inputPStates: readonly string[]
    readonly outputPStates: readonly string[]
    readonly triggers?: readonly string[]
  }[]
  readonly triggers: readonly {
    readonly name: string
    readonly readPStates: readonly string[]
    readonly emitDepots: readonly string[]
  }[]
  readonly guardedCommands: readonly {
    readonly name: string
    readonly readPStates: readonly string[]
    readonly emitDepots: readonly string[]
  }[]
}

export interface ValidatedTopologyGraph {
  readonly topologicalOrder: readonly string[]
  readonly pstateOwner: ReadonlyMap<string, string>
  readonly depotSubscribers: ReadonlyMap<string, readonly string[]>
  readonly pstateSubscribers: ReadonlyMap<string, readonly string[]>
}

/**
 * Validates the module's dataflow graph using the exact acyclicity rule from
 * apps/wiki-explorations/src/graph.ts:
 * - Dataflow edges (Depot -> Transformation, PState -> Transformation, Transformation -> PState)
 *   must form a strict DAG.
 * - Trigger and guarded command outgoing edges (Trigger -> Depot) are excluded from cycle
 *   detection because they emit future asynchronous events into depots rather than feeding
 *   synchronously within a single microbatch pass.
 * - Single-writer Rama ownership: each PState has at most one owning transformation.
 */
export function validateTopologyGraph(
  spec: TopologyGraphSpec,
): Effect.Effect<ValidatedTopologyGraph, GraphValidationError> {
  const errors: string[] = []
  const depots = new Set(spec.depotNames)
  const pstates = new Set(spec.pstateNames)
  const triggers = new Set(spec.triggers.map((trigger) => trigger.name))

  if (depots.size !== spec.depotNames.length) {
    errors.push("Depot names must be unique.")
  }
  if (pstates.size !== spec.pstateNames.length) {
    errors.push("PState names must be unique.")
  }
  if (triggers.size !== spec.triggers.length) {
    errors.push("Trigger names must be unique.")
  }

  const transformationIds = new Set<string>()
  const pstateOwner = new Map<string, string>()
  const depotSubscribers = new Map<string, string[]>()
  const pstateSubscribers = new Map<string, string[]>()

  for (const transformation of spec.transformations) {
    if (transformationIds.has(transformation.id)) {
      errors.push(`Duplicate transformation ID: ${transformation.id}`)
    }
    transformationIds.add(transformation.id)

    for (const depotName of transformation.inputDepots) {
      if (!depots.has(depotName)) {
        errors.push(`Transformation "${transformation.id}" references unknown depot "${depotName}".`)
      } else {
        depotSubscribers.set(depotName, [
          ...(depotSubscribers.get(depotName) ?? []),
          transformation.id,
        ])
      }
    }

    for (const pstateName of transformation.inputPStates) {
      if (!pstates.has(pstateName)) {
        errors.push(
          `Transformation "${transformation.id}" reads unknown PState "${pstateName}".`,
        )
      } else {
        pstateSubscribers.set(pstateName, [
          ...(pstateSubscribers.get(pstateName) ?? []),
          transformation.id,
        ])
      }
    }

    for (const pstateName of transformation.outputPStates) {
      if (!pstates.has(pstateName)) {
        errors.push(
          `Transformation "${transformation.id}" writes unknown PState "${pstateName}".`,
        )
        continue
      }
      const existingOwner = pstateOwner.get(pstateName)
      if (existingOwner !== undefined && existingOwner !== transformation.id) {
        errors.push(
          `PState "${pstateName}" has multiple writers ("${existingOwner}" and "${transformation.id}"). Each PState must have a single owning transformation.`,
        )
      }
      pstateOwner.set(pstateName, transformation.id)
    }

    for (const triggerName of transformation.triggers ?? []) {
      if (!triggers.has(triggerName)) {
        errors.push(
          `Transformation "${transformation.id}" references unknown trigger "${triggerName}".`,
        )
      }
    }
  }

  for (const trigger of spec.triggers) {
    for (const pstateName of trigger.readPStates) {
      if (!pstates.has(pstateName)) {
        errors.push(`Trigger "${trigger.name}" reads unknown PState "${pstateName}".`)
      }
    }
    for (const depotName of trigger.emitDepots) {
      if (!depots.has(depotName)) {
        errors.push(`Trigger "${trigger.name}" emits to unknown depot "${depotName}".`)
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

  // Kahn's topological sort over transformation -> transformation dependencies induced by PStates.
  const outgoing = new Map<string, Set<string>>()
  const inDegree = new Map<string, number>()

  for (const transformation of spec.transformations) {
    outgoing.set(transformation.id, new Set())
    inDegree.set(transformation.id, 0)
  }

  for (const transformation of spec.transformations) {
    for (const inputPState of transformation.inputPStates) {
      const producerId = pstateOwner.get(inputPState)
      if (producerId === undefined) continue
      // A transformation is allowed to read its own owned PState (stateful incremental state),
      // so self-edges are not cycles between distinct transformations.
      if (producerId === transformation.id) continue
      const targets = outgoing.get(producerId)
      if (targets !== undefined && !targets.has(transformation.id)) {
        targets.add(transformation.id)
        inDegree.set(transformation.id, (inDegree.get(transformation.id) ?? 0) + 1)
      }
    }
  }

  const queue: string[] = []
  for (const transformation of spec.transformations) {
    if ((inDegree.get(transformation.id) ?? 0) === 0) {
      queue.push(transformation.id)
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

  if (topologicalOrder.length !== spec.transformations.length) {
    errors.push("Dataflow graph contains a cycle across transformations and PStates.")
  }

  if (errors.length > 0) {
    return Effect.fail(new GraphValidationError({ errors }))
  }

  return Effect.succeed({
    topologicalOrder,
    pstateOwner,
    depotSubscribers,
    pstateSubscribers,
  })
}
