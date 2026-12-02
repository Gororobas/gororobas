---
name: pipe-the-value-being-transformed
subject: TypeScript data transformations with Effect.
requirement: Use a left-to-right pipeline when it keeps the value being
  transformed in focus, using data-last Effect operations for its steps. Prefer
  a direct call when a pipe merely rearranges that call.
purpose: A reader can follow the data without mentally reversing calls or
  unwrapping ceremonial pipelines.
---
