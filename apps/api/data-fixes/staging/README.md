# Staging-only data fixes

Fixes in this folder run on staging only: `data.yml` refuses them for production (D-105). The rules in `../README.md` apply.

- `0001` creates one synthetic account with no role, and its audit entry (D-106).
- `0002` and `0003` **must fail** with `audit_log is append-only`: they prove the triggers on the remote database (`docs/operations/deploy.md`).
