import { Array as EffectArray, Effect, Layer, Option, Predicate, Record, Result } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { JazzBackend } from "jazz-tools/effect/backend"

const handleJazzHttpRequest = Effect.fn("JazzRoutes.handle")(function* (
  request: HttpServerRequest.HttpServerRequest,
) {
  const jazzBackend = yield* JazzBackend
  const urlOption = HttpServerRequest.toURL(request)

  const targetUrl = Option.match(urlOption, {
    onNone: () => `http://localhost${request.url}`,
    onSome: (url) => url.toString(),
  })

  const headers = new Headers()

  EffectArray.forEach(Record.toEntries(request.headers), ([key, value]) => {
    if (Predicate.isString(value)) {
      headers.set(key, value)
    }
  })

  const isBodyless = request.method === "GET" || request.method === "HEAD"

  const body = isBodyless ? undefined : yield* request.arrayBuffer

  const requestInit: RequestInit =
    body !== undefined && body.byteLength > 0
      ? { method: request.method, headers, body }
      : { method: request.method, headers }

  const webRequest = new Request(targetUrl, requestInit)

  const responseOutcome = yield* Effect.result(
    Effect.tryPromise({
      try: () => jazzBackend.jazz.handle(webRequest),
      catch: (cause) => String(cause),
    }),
  )

  return Result.match(responseOutcome, {
    onFailure: (failure) =>
      HttpServerResponse.text(`Jazz transport error: ${failure}`, { status: 500 }),
    onSuccess: (response) => HttpServerResponse.fromWeb(response),
  })
})

export const JazzRoutesLayer = Layer.mergeAll(
  HttpRouter.add("*", "/jazz", handleJazzHttpRequest),
  HttpRouter.add("*", "/jazz/*", handleJazzHttpRequest),
)
