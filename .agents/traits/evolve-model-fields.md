---
name: evolve-model-fields
subject: Effect UI update handlers and helpers that change some fields of a
  component Model or of a plain struct inside it.
requirement: Change fields with `$.evolve`, or with `UiStruct.evolve` for a
  struct inside the Model or a helper that returns a bare struct. Do not copy
  a struct with object spread or `Object.assign` to change some of its fields.
applicability: Domain values built outside a component, such as documents in
  a framework-independent domain module, may use spread or their own
  constructors. A `Schema.Class` instance is rebuilt with its constructor,
  since `evolve` drops the prototype.
purpose: Changes are checked field by field against the Model's type, and a
  reader sees only what changed.
---
Write `UiStruct.evolve(editor, { saveState: SaveState.Saving() })`, or data-last inside `$.evolve`:
`maybeEditor: Option.map(UiStruct.evolve({ maybeSelectedSlideId: Option.some(id) }))`.
