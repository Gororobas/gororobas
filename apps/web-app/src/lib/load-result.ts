import { Cause, Option, Result } from "effect"
import { AsyncResult } from "effect/reactivity"

export const isRefreshing = <Data, Failure>(
  state: AsyncResult.AsyncResult<Data, Failure>,
): boolean => AsyncResult.isSuccess(state) && state.waiting

export const isStale = <Data, Failure>(state: AsyncResult.AsyncResult<Data, Failure>): boolean =>
  AsyncResult.isFailure(state) && Option.isSome(state.previousSuccess)

/** Keep the previous data visible during a refresh or when the refresh fails. */
export const matchLoaded = <Data, Failure, Loaded, Failed, Empty>(
  state: AsyncResult.AsyncResult<Data, Failure>,
  handlers: {
    readonly onData: (data: Data) => Loaded
    readonly onFailure: (error: Failure) => Failed
    readonly onEmpty: () => Empty
  },
): Loaded | Failed | Empty => {
  const data = AsyncResult.value(state)
  if (Option.isSome(data)) return handlers.onData(data.value)
  if (AsyncResult.isFailure(state)) {
    const error = Cause.findError(state.cause)
    if (Result.isSuccess(error)) return handlers.onFailure(error.success)
  }
  return handlers.onEmpty()
}
