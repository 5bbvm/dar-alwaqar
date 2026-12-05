# Erasure procedure (D-020, D-070, D-089)

This document describes **how** an erasure reaches every copy of a person's data. It contains no personal data and none may be added (D-043).

## What the application does

- An erasure (anonymise or hard delete) is one database batch: the person, every participant's rows and the audit entry change together or not at all. See D-089.
- The audit log keeps opaque IDs only, so it holds nothing that identifies the person.

## Copies outside the live database

| Copy                     | How long it holds the data  | What to do                                                                                                                     |
| ------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| D1 Time Travel           | 30 days                     | Nothing: it expires. A restore inside this window brings the person back, so re-apply erasures (below).                        |
| Nightly export (R2)      | The bucket lock period      | Nothing: it expires with the lock. The export is age-encrypted (D-028).                                                        |
| Weekly off-platform copy | Until the holder deletes it | The holder deletes copies older than the retention period set by the data-protection gate. Record the deletion date, no names. |

## After a restore

1. List the erasures since the restore point from the audit log (`person.anonymised`, `person.deleted`, by subject ID).
2. Re-run each erasure through the erasure service, with no actor (maintenance). **Not yet possible in production:** there is no erasure endpoint, and maintenance scripts may not import modules (D-084). Providing a way is a T0.8 blocker, so no restore may reopen the service before it exists.
3. Check that the audit log shows one entry per re-applied erasure.

Providing and automating this is a T0.8 blocker (ROADMAP).

## Audit retention purge

The audit log is append-only: triggers abort `UPDATE` and `DELETE`. A purge past the retention period is a deliberate maintenance act, never application code (the application's SQL cannot contain DROP).

1. Take a fresh export first.
2. In one maintenance session: drop the `audit_log_no_delete` trigger, delete the expired rows, then recreate the trigger exactly as in migration 0004.
3. Confirm the trigger exists again (`sqlite_master`) and record the purge in the maintainer's log.
