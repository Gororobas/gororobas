import { describe, expect, it } from "@effect/vitest"
import { WikiArticleId } from "@gororobas/claims-domain"
import { Array as EffectArray, Duration, Effect, Fiber, Option, Ref, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"

import { type SlowPropertyReport, streamLensProperties } from "../src/services/lens-runner.js"

const testArticleId = Schema.decodeSync(WikiArticleId)("01900000-0000-7000-8000-000000000999")

describe("streamLensProperties", () => {
  it.effect("emits a single all-ready snapshot when every property settles within 1 second", () =>
    Effect.gen(function* () {
      const tasks = [
        {
          propertyId: "names",
          run: Effect.sleep(Duration.millis(100)).pipe(Effect.as("Gliricídia")),
        },
        {
          propertyId: "stratum",
          run: Effect.sleep(Duration.millis(250)).pipe(Effect.as("HIGH")),
        },
        {
          propertyId: "pruning",
          run: Effect.sleep(Duration.millis(400)).pipe(Effect.as("GOOD")),
        },
      ]

      const fiber = yield* Stream.runCollect(
        streamLensProperties({
          articleId: testArticleId,
          lensId: "agroforestry",
          tasks,
          concurrency: 6,
          initialBatchWindow: Duration.seconds(1),
        }),
      ).pipe(Effect.forkChild)

      yield* TestClock.adjust(Duration.millis(450))

      const snapshots = yield* Fiber.join(fiber)

      expect(snapshots.length).toBe(1)

      const onlySnapshot = snapshots[0]

      expect(onlySnapshot).toBeDefined()
      expect(EffectArray.every(onlySnapshot ?? [], (item) => Option.isSome(item.state))).toBe(true)
    }),
  )

  it.effect(
    "emits ready + loading at 1s, streams stragglers incrementally, and enforces concurrency <= 6",
    () =>
      Effect.gen(function* () {
        const activeRef = yield* Ref.make(0)

        const peakRef = yield* Ref.make(0)

        const makeTrackedTask = (propertyId: string, delayMs: number) => ({
          propertyId,
          run: Effect.gen(function* () {
            const current = yield* Ref.updateAndGet(activeRef, (n) => n + 1)

            yield* Ref.update(peakRef, (peak) => Math.max(peak, current))
            yield* Effect.sleep(Duration.millis(delayMs))
            yield* Ref.update(activeRef, (n) => n - 1)

            return propertyId
          }),
        })

        const tasks = [
          makeTrackedTask("p1", 200),
          makeTrackedTask("p2", 300),
          makeTrackedTask("p3", 400),
          makeTrackedTask("p4", 500),
          makeTrackedTask("p5", 600),
          makeTrackedTask("p6", 1500),
          makeTrackedTask("p7", 1200),
          makeTrackedTask("p8", 1800),
        ]

        const fiber = yield* Stream.runCollect(
          streamLensProperties({
            articleId: testArticleId,
            lensId: "botany",
            tasks,
            concurrency: 6,
            initialBatchWindow: Duration.seconds(1),
          }),
        ).pipe(Effect.forkChild)

        yield* TestClock.adjust(Duration.seconds(5))

        const snapshots = yield* Fiber.join(fiber)

        const peakConcurrency = yield* Ref.get(peakRef)

        expect(peakConcurrency).toBeLessThanOrEqual(6)
        expect(snapshots.length).toBeGreaterThan(1)

        const firstSnapshot = snapshots[0] ?? []

        const readyInFirst = EffectArray.filter(firstSnapshot, (item) => Option.isSome(item.state))

        const loadingInFirst = EffectArray.filter(firstSnapshot, (item) =>
          Option.isNone(item.state),
        )

        expect(readyInFirst.length).toBeGreaterThan(0)
        expect(loadingInFirst.length).toBeGreaterThan(0)

        const lastSnapshot = snapshots[snapshots.length - 1] ?? []

        expect(EffectArray.every(lastSnapshot, (item) => Option.isSome(item.state))).toBe(true)
      }),
  )

  it.effect("fires slow-property telemetry when a property exceeds 10 seconds", () =>
    Effect.gen(function* () {
      const slowReportsRef = yield* Ref.make<ReadonlyArray<SlowPropertyReport>>([])

      const tasks = [
        {
          propertyId: "fast-prop",
          run: Effect.sleep(Duration.millis(50)).pipe(Effect.as("ok")),
        },
        {
          propertyId: "very-slow-prop",
          run: Effect.sleep(Duration.seconds(12)).pipe(Effect.as("done")),
        },
      ]

      const fiber = yield* Stream.runCollect(
        streamLensProperties({
          articleId: testArticleId,
          lensId: "overview",
          tasks,
          initialBatchWindow: Duration.seconds(1),
          slowThreshold: Duration.seconds(10),
          onSlowProperty: (report) =>
            Ref.update(slowReportsRef, (existing) => [...existing, report]),
        }),
      ).pipe(Effect.forkChild)

      yield* TestClock.adjust(Duration.seconds(13))

      const snapshots = yield* Fiber.join(fiber)

      const reports = yield* Ref.get(slowReportsRef)

      expect(snapshots.length).toBe(2)
      expect(reports.length).toBe(1)
      expect(reports[0]?.propertyId).toBe("very-slow-prop")
      expect(reports[0]?.lensId).toBe("overview")
      expect(reports[0]?.elapsedMs).toBeGreaterThanOrEqual(10_000)
    }),
  )
})
