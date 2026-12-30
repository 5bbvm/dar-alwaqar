# Staging-only data fixes

Fixes in this folder run on staging only: `data.yml` refuses them for production (D-105). The rules in `../README.md` apply.

- `0001` creates one synthetic account with no role, and its audit entry (D-106).
- `0002`, `0003` and `0004` **must fail** with `audit_log is append-only`: they prove the triggers on the remote database (`docs/operations/deploy.md`).
- `0005` creates one synthetic person for the erasure drill (`docs/operations/restore.md`). Run it once.
- `0006` **must fail** with `malformed JSON`, and leave no row behind: it proves that a failed fix is not half applied.
- `0007` proves the computed search column of T1.3a on a table of its own, which it drops. It must succeed.
- `0008` **must fail** with `section_schedule overlaps`, and leave no row behind: it proves the overlap trigger of T1.2 (D-128). Run it once, after migration 0013.
