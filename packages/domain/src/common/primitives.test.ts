import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"

import { HttpUrl } from "./primitives.js"

describe("HttpUrl", () => {
  it("accepts web addresses and rejects every other scheme", () => {
    const accepts = Schema.is(HttpUrl)

    expect(["https://gororobas.com/a?b=1", "HTTP://example.com"].every(accepts)).toBe(true)

    expect(
      ["javascript:alert(1)", "data:text/html,x", "mailto:a@b.co", "example.com", "https://"].some(
        accepts,
      ),
    ).toBe(false)
  })
})
