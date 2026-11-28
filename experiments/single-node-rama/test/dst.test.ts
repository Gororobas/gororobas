import { Effect } from "effect"
import { describe, expect, it } from "vitest"

import { runDeterministicSimulation } from "../src/simulation/simulator.js"

describe("Deterministic Simulation Testing (DST)", () => {
  it("preserves all Rama engine & Wiki domain invariants across 20 seeds with injected crashes, flaky external fetches, guarded commands, and mid-flight rebuilds", async () => {
    const seeds = Array.from({ length: 20 }, (_, index) => 1001 + index * 37)
    let totalSteps = 0
    let totalCrashes = 0
    let totalRebuilds = 0
    let totalTriggers = 0

    for (const seed of seeds) {
      const summary = await Effect.runPromise(
        runDeterministicSimulation({
          seed,
          steps: 80,
          crashProbability: 0.3,
          transientFetchFailureProbability: 0.35,
        }),
      )
      expect(summary.committedOffset).toBe(summary.totalDepotRecords)
      expect(summary.rebuildsVerified).toBeGreaterThanOrEqual(1)
      totalSteps += summary.steps
      totalCrashes += summary.injectedCrashes
      totalRebuilds += summary.rebuildsVerified
      totalTriggers += summary.triggersAttempted
    }

    expect(totalSteps).toBe(1600)
    expect(totalCrashes).toBeGreaterThan(0)
    expect(totalRebuilds).toBeGreaterThanOrEqual(20)
    expect(totalTriggers).toBeGreaterThan(0)
  })

  it("is 100% deterministic: replaying the same seed yields the exact same trace, crashes, and final offset", async () => {
    const run1 = await Effect.runPromise(
      runDeterministicSimulation({
        seed: 424242,
        steps: 60,
        crashProbability: 0.35,
        transientFetchFailureProbability: 0.4,
      }),
    )
    const run2 = await Effect.runPromise(
      runDeterministicSimulation({
        seed: 424242,
        steps: 60,
        crashProbability: 0.35,
        transientFetchFailureProbability: 0.4,
      }),
    )

    expect(run1.totalDepotRecords).toBe(run2.totalDepotRecords)
    expect(run1.committedOffset).toBe(run2.committedOffset)
    expect(run1.injectedCrashes).toBe(run2.injectedCrashes)
    expect(run1.guardedCommandsAccepted).toBe(run2.guardedCommandsAccepted)
    expect(run1.guardedCommandsRejected).toBe(run2.guardedCommandsRejected)
    expect(run1.trace).toEqual(run2.trace)
  })
})
