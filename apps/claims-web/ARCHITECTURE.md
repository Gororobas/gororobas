# Claims-Web Architecture

## Overview

`apps/claims-web` is a claim-based, lens-projected Plant Wiki frontend built with `@effect/ui`, `@effect/ui-kit`, `@pleat/ui`, and Jazz 2.0.

Instead of storing or querying a canonical database table of "the true height" or "the true pruning response" for each species, all botanical, agroforestry, culinary, and rich-text facts arrive as an immutable event soup:

1. **`ClaimAdded`**: User-submitted and migrated assertions (`NAME`, `SCIENTIFIC_NAME`, `ARTICLE_TEXT` stored as incremental `LoroDocUpdate` deltas, `PRUNING_RESPONSE`, `STRATUM`, `SUCCESSIONAL_GROUP`, `LIFECYCLE`, `EDIBLE_PART`, `PLANT_USAGE`, numeric ranges, photos, external IDs, optional `context` & `note`).
2. **`ExternalDataObserved`**: Server-ingested snapshots from `WIKIDATA`, `GBIF`, and `SYNTROPEDIA` keyed by `entityObservedId = "${articleId}:${provider}"`, filtered on read so only the latest `$createdAt` observation per `(articleId, provider)` enters projection.

## Local-First Sync & Authority-Gated Writes

- **Reads (Local-First via `/jazz`)**: `JazzSessionService` opens a Jazz client session (`initial: "device"` for frictionless guest browsing, upgrading to local-first storage) and subscribes reactively to `articles`, `profiles`, `claimEvents`, and `externalDataObservations`.
- **Writes (Authority Gate via `/api/*`)**: No client table permission grants direct Jazz writes. Creating articles or submitting claims goes through `ClaimsApi` (`POST /api/articles`, `POST /api/claims`), which checks session attribution, applies the 20 claims/minute rate limit, and persists events on the authority DB so Jazz replicates them back to clients.

## Decoupled Properties & Bounded Streaming Runner

Each property is declared once as a reusable `PropertyDefinition<Value>` separating:
- **Source (`Effect`)**: Reads from the synced `ArticleBundle` (claims, latest observations, contributor profiles) and computes its synthesized projection + source provenance list.
- **View (`renderOverview`, `renderAttributionSheet`)**: Renders the compact `overviewClaim` card as well as the detailed breakdown sheet (distribution bars, contributor report cards, external observation citations).

`streamLensProperties` executes a lens's active property set using Effect `Stream`:
- Bounded concurrency (`concurrency: 6`) via `Effect.forEach`.
- **1-second initial batch gate**: If every property resolves within `1s`, a single complete snapshot emits at once without showing loading skeletons. If any property exceeds `1s`, ready properties emit at `1s` alongside `Loading` placeholders, and stragglers stream in incrementally as they settle.
- **Slow-property telemetry (`10s`)**: Each in-flight source races against a `10s` deadline that posts `{ articleId, lensId, propertyId, elapsedMs }` to `POST /api/telemetry/slow-property`.

## Lens-Owned Article Headers & Future Full-Page Extensibility

Currently, each **Lens** (`Overview`, `Agroforestry`, `Cooking`, `Botany`) defines:
1. Its own **Article Header** (selecting the most relevant identity cues — e.g. Taxon classification pill for `Botany`, Stratum & Pruning consortium for `Agroforestry`, Edible parts & Origin for `Cooking`), with click-to-open header sheets.
2. An ordered sequence of named sections referencing shared `PropertyDefinition`s.

### Future Extension: Full-Page Lens Composition

As Gororobas expands beyond plant properties to include **Publications**, **Seed Swaps**, **Field Observations**, and **Regional Discussions**, the `LensDefinition` contract is structured to evolve from `{ renderHeader, sections }` into a **full-page composition contract**:

- A Lens can declare **associated entity queries and filters** (for example, `Culinary` filtering associated publications to recipes, fermentation notes, and edible preparations; `Agroforestry` sorting consortia and pruning logs to the top and placing general bibliography below; `Botany` elevating nomenclatural references and herbarium specimens above field notebooks).
- Because each property and page block is an independent Effect `Stream` producer, full-page Lenses compose naturally without baking one canonical layout order into the server or database.
