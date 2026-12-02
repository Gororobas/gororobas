import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { runDeterministicSimulation } from "../src/simulation/simulator.js"

describe("Deterministic Simulation Testing (DST)", () => {
  it.effect(
    "preserves all Rama engine & Wiki domain invariants across 20 seeds with injected crashes, flaky Effect Workflows, guarded commands, and mid-flight rebuilds",
    () =>
      Effect.gen(function* () {
        const seeds = Array.from({ length: 20 }, (_, index) => 1001 + index * 37)
        let totalSteps = 0
        let totalCrashes = 0
        let totalRebuilds = 0
        let totalWorkflows = 0

        for (const seed of seeds) {
          const summary = yield* runDeterministicSimulation({
            seed,
            steps: 80,
            crashProbability: 0.3,
            transientFetchFailureProbability: 0.35,
          })
          expect(summary.committedOffset).toBe(summary.totalDepotRecords)
          expect(summary.rebuildsVerified).toBeGreaterThanOrEqual(1)
          totalSteps += summary.steps
          totalCrashes += summary.injectedCrashes
          totalRebuilds += summary.rebuildsVerified
          totalWorkflows += summary.workflowsAttempted
        }

        expect(totalSteps).toBe(1600)
        expect(totalCrashes).toBeGreaterThan(0)
        expect(totalRebuilds).toBeGreaterThanOrEqual(20)
        expect(totalWorkflows).toBeGreaterThan(0)
      }),
  )

  it.effect(
    "is 100% deterministic: replaying the same seed yields the exact same trace, crashes, and final offset",
    () =>
      Effect.gen(function* () {
        const run1 = yield* runDeterministicSimulation({
          seed: 424242,
          steps: 60,
          crashProbability: 0.35,
          transientFetchFailureProbability: 0.4,
        })
        const run2 = yield* runDeterministicSimulation({
          seed: 424242,
          steps: 60,
          crashProbability: 0.35,
          transientFetchFailureProbability: 0.4,
        })

        expect(run1.totalDepotRecords).toBe(run2.totalDepotRecords)
        expect(run1.committedOffset).toBe(run2.committedOffset)
        expect(run1.injectedCrashes).toBe(run2.injectedCrashes)
        expect(run1.guardedCommandsAccepted).toBe(run2.guardedCommandsAccepted)
        expect(run1.guardedCommandsRejected).toBe(run2.guardedCommandsRejected)
        expect(run1.trace).toEqual(run2.trace)
      }),
  )
})
