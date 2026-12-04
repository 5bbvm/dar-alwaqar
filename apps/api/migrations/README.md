# Migrations (D-072)

Forward-only SQL migrations for the `DB` binding, applied by `wrangler d1 migrations apply`. Wrangler records the applied ones in its `d1_migrations` table.

- **Names:** `NNNN_lowercase_name.sql`, numbered consecutively from `0001`.
- **Immutable once locked:** after writing a migration, run `pnpm --filter @dar-alwaqar/api migrations:lock`. `pnpm contract` fails if a locked migration is edited, removed or renamed, or if a migration is not locked. To change the schema, add a new migration.
- **Compatible with the previous release** (expand/contract). Table rebuilds use `PRAGMA defer_foreign_keys = true`.
- **Trigger bodies** use uppercase `BEGIN … END;`.
- **Applying:** locally with `pnpm --filter @dar-alwaqar/api db:migrate:local`. Remote databases are migrated only from CI (T0.8).
- **Data:** never real personal data (D-067). Seeds are synthetic.
