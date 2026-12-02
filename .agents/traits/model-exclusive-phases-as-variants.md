---
name: model-exclusive-phases-as-variants
subject: Application model fields describing one workflow.
requirement: Represent mutually exclusive phases as a Schema-backed union with
  phase-specific data on the corresponding variant. Keep independent facts
  independent; a genuinely binary flag is fine.
purpose: An impossible state should not need defensive checks in every reader.
---
