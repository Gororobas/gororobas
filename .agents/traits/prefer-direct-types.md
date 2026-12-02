---
name: prefer-direct-types
subject: TypeScript annotations and aliases for application data.
requirement: Use the named type directly, or let TypeScript infer it. If an
  owned model or schema defines the type but does not expose a name for it, name
  it once there. Only compute a type with indexed access, Extract, or another
  utility when a direct type or inference cannot express the required
  relationship.
purpose: Readers should see which concept a function accepts, not how to find it
  inside another type.
---
