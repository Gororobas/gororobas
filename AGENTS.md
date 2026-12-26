# Gororobas.com

## Domain & Glossary

Read `DOMAIN.md` for the product domain, guiding principles (contextualization, social circles, claim-based wiki, lenses, encrypted personal journal), and open questions. Check `GLOSSARY.md` for canonical terminology used in code, schemas, and APIs.

## Vendor references

References declared in `agent-reference.json` are fetched with `npx agent-reference get <name> --path`.

- **Effect v4:** includes breaking changes from Effect v3. Read its source (`npx agent-reference get effect --path`) when proposing changes.
- **Jazz v2:** we use **Jazz v2** (`jazz-tools` v2 — `s.defineSchema`, `s.table`, `definePermissions`, client-side queries + permissions), **not** Jazz classic. CoValues no longer exist in Jazz v2 — see https://jazz.tools/ and read its source (`npx agent-reference get jazz-tools --path`) before writing Jazz code.

## Design file (`design/main.bl`)

`design/main.bl` is a Brilliant canvas, with its tokens in the `gororobas` design system (`design/Styles/gororobas.ds`). Edit both only through the Brilliant MCP tools: they're plain text on disk, but the app owns them while open and discards edits made behind its back. `design/explorations.bl` holds sketches and inspiration; it shouldn't be treated as the reference.

Use tokens (`$pen.tone...`, `$pen.space...`; the `pen.` prefix is left over from a Pencil import) in the design, not literal colors, and compose screens from component instances, so token and component changes propagate.

## Ensuring quality

⚠️ **CRITICAL**: always run the following to ensure your contribution is correct:

`pnpm run quality-gates`

It runs `pnpm run fix` (format and lint with auto-fixes) and then `pnpm run check`, the non-mutating gate CI runs: formatting, type checks, lint, every test, and the test inventory. Run `pnpm run check` alone to verify without changing files.

`.claude/settings.json` formats files after each edit and type-checks changed TypeScript before Claude stops.
