import type { WikiArticleId } from "@gororobas/claims-domain"
import {
  Array as EffectArray,
  Clock,
  Duration,
  Effect,
  Fiber,
  HashMap,
  Option,
  Queue,
  Ref,
  Result,
  Stream,
} from "effect"

export interface ReadyPropertyValue<Val> {
  readonly value: Val
  readonly elapsedMs: number
}

export type PropertyCellState<Val> = Option.Option<ReadyPropertyValue<Val>>

export interface EvaluatedPropertyItem<Val> {
  readonly propertyId: string
  readonly state: PropertyCellState<Val>
}

export interface LensPropertyTask<Val> {
  readonly propertyId: string
  readonly run: Effect.Effect<Val>
}

export interface SlowPropertyReport {
  readonly articleId: WikiArticleId
  readonly lensId: string
  readonly propertyId: string
  readonly elapsedMs: number
}

export interface StreamLensPropertiesConfig<Val> {
  readonly articleId: WikiArticleId
  readonly lensId: string
  readonly tasks: ReadonlyArray<LensPropertyTask<Val>>
  readonly concurrency?: number
  readonly initialBatchWindow?: Duration.Input
  readonly slowThreshold?: Duration.Input
  readonly onSlowProperty?: (report: SlowPropertyReport) => Effect.Effect<void>
}

type RunnerSignal<Val> = Option.Option<{
  readonly index: number
  readonly value: Val
  readonly elapsedMs: number
}>

const defaultConcurrency = 6

const makeSnapshot = <Val>(
  tasks: ReadonlyArray<LensPropertyTask<Val>>,
  resolved: HashMap.HashMap<number, ReadyPropertyValue<Val>>,
): ReadonlyArray<EvaluatedPropertyItem<Val>> =>
  EffectArray.map(tasks, (task, index) => ({
    propertyId: task.propertyId,
    state: HashMap.get(resolved, index),
  }))

const runSingleTask = Effect.fn("LensRunner.runSingleTask")(function* <Val>(params: {
  readonly articleId: WikiArticleId
  readonly lensId: string
  readonly task: LensPropertyTask<Val>
  readonly index: number
  readonly slowThresholdMs: number
  readonly onSlowProperty: Option.Option<(report: SlowPropertyReport) => Effect.Effect<void>>
  readonly queue: Queue.Queue<RunnerSignal<Val>>
}) {
  const startedAt = yield* Clock.currentTimeMillis

  const watcherFiberOpt = yield* Option.match(params.onSlowProperty, {
    onNone: () => Effect.succeed(Option.none<Fiber.Fiber<void, never>>()),
    onSome: (notifySlow) =>
      Effect.sleep(Duration.millis(params.slowThresholdMs)).pipe(
        Effect.andThen(() =>
          Clock.currentTimeMillis.pipe(
            Effect.flatMap((nowMs) =>
              notifySlow({
                articleId: params.articleId,
                lensId: params.lensId,
                propertyId: params.task.propertyId,
                elapsedMs: nowMs - startedAt,
              }),
            ),
          ),
        ),
        Effect.forkChild,
        Effect.asSome,
      ),
  })

  const value = yield* params.task.run.pipe(
    Effect.ensuring(
      Option.match(watcherFiberOpt, {
        onNone: () => Effect.void,
        onSome: Fiber.interrupt,
      }),
    ),
  )

  const finishedAt = yield* Clock.currentTimeMillis

  yield* Queue.offer(
    params.queue,
    Option.some({
      index: params.index,
      value,
      elapsedMs: Math.max(0, finishedAt - startedAt),
    }),
  )
})

/**
 * Execute lens property sources concurrently with a 1-second initial batch window:
 * if every property settles within 1s, emit once with all values ready; otherwise emit
 * ready properties + loading placeholders at 1s, then stream remaining properties live.
 */
export const streamLensProperties = <Val>(
  config: StreamLensPropertiesConfig<Val>,
): Stream.Stream<ReadonlyArray<EvaluatedPropertyItem<Val>>> =>
  EffectArray.match(config.tasks, {
    onEmpty: () => Stream.succeed([]),
    onNonEmpty: (tasks) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.unbounded<RunnerSignal<Val>>()

          const resolvedRef = yield* Ref.make(
            HashMap.empty<number, { readonly value: Val; readonly elapsedMs: number }>(),
          )

          const windowOpenRef = yield* Ref.make(true)

          const windowMs = Duration.toMillis(
            Duration.fromInputUnsafe(config.initialBatchWindow ?? Duration.seconds(1)),
          )

          const slowThresholdMs = Duration.toMillis(
            Duration.fromInputUnsafe(config.slowThreshold ?? Duration.seconds(10)),
          )

          const onSlowOpt = Option.fromNullishOr(config.onSlowProperty)

          const timerFiber = yield* Effect.sleep(Duration.millis(windowMs)).pipe(
            Effect.andThen(Queue.offer(queue, Option.none())),
            Effect.forkScoped,
          )

          const workersFiber = yield* Effect.forEach(
            tasks,
            (task, index) =>
              runSingleTask({
                articleId: config.articleId,
                lensId: config.lensId,
                task,
                index,
                slowThresholdMs,
                onSlowProperty: onSlowOpt,
                queue,
              }),
            { concurrency: config.concurrency ?? defaultConcurrency },
          ).pipe(Effect.forkScoped)

          return Stream.fromQueue(queue).pipe(
            Stream.mapEffect((signal) =>
              Option.match(signal, {
                onNone: () =>
                  Effect.gen(function* () {
                    yield* Ref.set(windowOpenRef, false)
                    const resolved = yield* Ref.get(resolvedRef)

                    return Result.succeed(makeSnapshot(tasks, resolved))
                  }),
                onSome: (settled) =>
                  Effect.gen(function* () {
                    const updatedResolved = yield* Ref.updateAndGet(resolvedRef, (map) =>
                      HashMap.set(map, settled.index, {
                        value: settled.value,
                        elapsedMs: settled.elapsedMs,
                      }),
                    )

                    const allSettled = HashMap.size(updatedResolved) === tasks.length
                    const windowOpen = yield* Ref.get(windowOpenRef)

                    if (allSettled) {
                      yield* Fiber.interrupt(timerFiber)
                      yield* Fiber.interrupt(workersFiber)

                      return Result.succeed(makeSnapshot(tasks, updatedResolved))
                    }

                    if (windowOpen) {
                      return Result.failVoid
                    }

                    return Result.succeed(makeSnapshot(tasks, updatedResolved))
                  }),
              }),
            ),
            Stream.filterMap((maybeSnapshot) => maybeSnapshot),
            Stream.takeUntil((snapshot) =>
              EffectArray.every(snapshot, (item) => Option.isSome(item.state)),
            ),
          )
        }).pipe(Effect.withSpan("LensRunner.streamLensProperties")),
      ),
  })
