# Gel export

With the legacy Gel connection configured, run from the workspace root:

```sh
pnpm --filter @gororobas/migration migrate
```

The command exports Gel records and rebuilds converted collections in `packages/migration/debug`. These local artifacts may contain private data and are ignored by Git. ID mappings persist between runs.

The former application-specific SQLite import and preview are available on the `next-archive` branch.
