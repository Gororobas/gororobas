# Glossary

Terms the code uses with one meaning only. When a concept here appears in code, schemas or the API, use its name as written.

## Content

**Language fallback**: when content isn't available in the requested language, readers fall back to the requested language, then Portuguese, Spanish and English (`languageFallbackOrder`).

**Interface language**: the `SupportedLanguage` a person reads the web app in, the first segment of every path (`/pt/gente`, `/en/people`). It's a language, never a locale: there is no geographic localization, and Intl gets regional tags (`pt-BR`, `es-419`, `en-US`) from `intlTags`. Paths without one redirect to the detected language: the saved preference, then the browser's, then the default, the first `SupportedLanguage` (English). Content loads in the interface language, falling back through `languageFallbackOrder` when it has no translation.

**Preferred language**: the `SupportedLanguage` a person chose for Gororobas to speak to them in, stored on their account and shown in their settings. It starts as the interface language they signed up in, and choosing another one in settings also switches the interface language. Emails a person asked for, such as sign-in codes, use the interface language of the device that asked.

**Deleted comment**: a publication comment its author deleted (or whose author deleted their account) while other people's replies remain under it. It keeps its place in the thread, with `deletedAt` set and no owner or content, and readers see "This comment has been deleted". A deleted comment no reply remains under is removed for good.

**External data observation**: one provider's answer to one external data fetch, keyed by `(provider, externalId)` and stored as an append-only record (raw responses on success, fetch error on failure). Wiki entities connect to observations through `ExternalIdClaim`s, and lenses decide which external data to render.

**Imported media**: a provider's photo downloaded into our own media assets by an external data fetch, so it's served at every size like uploads. It has no owner profile, carries the provider's credits and license, and each remote file is imported once.

**Successional group**: when a plant lives in natural succession, as syntropic agriculture groups plants (`SuccessionalGroup`): placentas I and II, secondaries I and II, and climax. Syntropedia calls it "grupo ecológico"; it isn't a stratum, which is about light, nor a lifecycle, which is about how long we keep the plant.

## Places

**Place**: a `PLACE` wiki entity: a specific geographic place people recognize, from countries and municipalities to biomes, watersheds, and protected areas (`PlaceKind`). General land/ecosystem types without a specific geography belong to `CONCEPT`.

**Gazetteer place**: a country, state or municipality from the gazetteer (Who's On First), identified by its `WhosOnFirstId`. It becomes a place wiki entity the first time something references it, created by the system and attributed to no one, along with its ancestors' entities. A gazetteer place never gets a second entity: an existing entity with its Who's On First ID, or else its Wikidata ID, is reused.

**Parent place**: the place containing another (`ContainedInPlaceClaim`): a municipality's state, a state's country.

**Profile location**: one entry of a profile's location timeline: a place, with an optional label and elevation, or free text in the owner's words, with optional partial dates and its own visibility. Coordinates are never stored. The **latest location** is the first entry in timeline order (open-ended entries, then the latest started); profile cards show it only when it's visible to the reader.

**Bookmark visibility**: who sees the wiki entities a profile saved (its bookmarks), set by the profile's `bookmarksVisibility`. Its owner always sees them; when a reader can't, the profile page leaves the saved section and tab out entirely.

**Profile photos**: images credited to the profile as the person who took them. Media they uploaded but didn't take isn't among them: it belongs with their contributions.

## Profiles

**Hidden profile**: what readers who may not see a profile get in its place where content it owns appears, such as a publication card's owner (`HiddenProfile`): no name, photo, location or ID. The web app shows it as a "Mysterious author".

## Handles

**Handle**: the readable, URL-safe name of a profile, publication or wiki entity (`Handle`). People check whether a handle is free before taking one, counting their own current handle as free. A wiki entity gets a handle per language the first time it has a name in that language, and keeps it after renames, so old links keep working.
