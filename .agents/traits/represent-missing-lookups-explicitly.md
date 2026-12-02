---
name: represent-missing-lookups-explicitly
subject: Missing values in application-owned Effect models, schemas, messages,
  and lookup results.
requirement: Use Option<A> for an application-owned value that may be absent,
  and Schema.Option(A) for its schema. Do not model that absence with null, T |
  null, Schema.NullOr, or another sentinel. Carry a possibly missing lookup as
  Option rather than asserting it exists.
applicability: Keep required wire, storage, and host representations intact.
  Convert nullable input to Option when it enters the model. A direct yes/no
  presence test need not construct an Option. Returning null to render no child
  is not model state.
purpose: Make absence explicit in application code without forcing external APIs
  to speak Option.
---
