# Data fixes

Reviewed SQL files that `data.yml` runs on a deployed database, besides migrations (D-092 item 2, D-105). Nothing else may change a deployed database's data from CI.

- **Names:** `NNNN_name.sql` (four digits, then lowercase words joined by `_`). `pnpm architecture` refuses anything else, links included.
- **`staging/`:** fixes for staging only. `data.yml` refuses them for production.
- **`closed/`:** fixes for a closed service only, such as the sign-in reset after a restore. `data.yml` refuses them unless the checkout says `closed` (D-110).
- **Each fix is idempotent:** running it twice must change nothing the second time. A reviewer checks this, because `data.yml` does not record which fixes ran.
- **A fix may refuse itself** when the database is not in the state it is for: its first statement then fails on purpose, and every later statement carries the same condition (D-110, `0001_signin_reset_after_restore.sql`).
- **No personal data,** ever: the repository is public (D-043). Fixes refer to rows by ID or by a condition, never by a person's name or contact details.
- **It writes an audit entry** when it changes a table that the backup holds. Otherwise the nightly backup could miss a change made while it reads (D-130). If it cannot, do not run it between 02:45 and 03:30 in Amman.
- **Running a fix:** dispatch `data.yml` with the environment, the environment's name typed again, `fix`, and the file's path (`docs/operations/deploy.md`). Production waits for the maintainer's approval, and records a Time Travel bookmark first.
- **Merging:** the conditions of D-112 apply to this folder.
