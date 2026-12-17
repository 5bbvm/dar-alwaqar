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

## The erasure ledger

Each erasure is also recorded in an R2 bucket outside the database, so a restore cannot undo it silently (D-107). An entry is an opaque person ID, the kind of erasure and the time. The app writes it within five minutes.

**Create the bucket once per environment, before the first deploy that needs it:** in the dashboard, R2 → Create bucket, with the jurisdiction **European Union**. The names are `dar-alwaqar-staging-ledger` and `dar-alwaqar-production-ledger`. Never empty, share or delete one. An entry cannot be withdrawn: that needs a decision first.

Two log lines need attention:

| Log event                      | What it means                                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `erasure.ledger_difference`    | Someone in the ledger is active in the database: a restore was not finished, or the bucket is the wrong one |
| `job.failed`, `erasure.ledger` | The ledger could not be read or written. Erasures since then are not recorded outside the database yet      |

## Erasing one person

Only the Cloudflare account holder does this, in their own terminal, never in CI or an agent's terminal. First check who asks and that they may, face to face.

1. Create a token for this run (`bootstrap-admin.md`, §The token for one run).
2. Run `pnpm --filter @dar-alwaqar/api erase:person --remote <staging|production>`.
3. Type the login code or the person ID. The command shows the name and the roles: check them.
4. Choose `anonymise` (the history stays, without a name) or `delete` (the history about the person goes too). **Neither can be undone.**
5. Type the person ID to confirm. If no active admin would remain, a second phrase is asked.
6. Wait. The app carries the request out within five minutes, and the command shows the result.
7. Revoke the token, and copy the last line into the operations log. It holds the request's ID, which is also in the audit entry, and no name.

- **If it ends without a result,** run `erasures:status --remote <env>` with the request's ID. A finished request is kept for 24 hours.
- **At most five people a day** can be erased this way.
- **The request cannot be taken back** once it is stored.

## After a restore

A restore brings erased people back. The service stays closed until they are erased again.

**1. Close the service.** Set `SERVICE_MODE` to `closed` for that environment in `wrangler.jsonc`, run `pnpm generate`, merge, and deploy (`deploy.md`). Check that the app shows the closed screen.

> If a deploy is impossible, close it in the dashboard: remove the Worker's route **and** its cron triggers. On staging, turn off its `workers.dev` address instead of the route. Removing only the address would let the jobs run on the restored copy.

**2. If the database still answers, run `erasures:reconcile --remote <env>` once before restoring.** It records erasures of the last minutes that the ledger does not have yet. Skip this if you closed from the dashboard: the Worker's jobs are off.

**3. Restore the database.** Use the runbook for the kind of copy (T0.8c).

**4. Bring the copy up to date:** `data.yml` → `migrate`. If you closed from the dashboard, now deploy with `SERVICE_MODE` closed, **before anything else**. Check that the app answers closed and that the cron triggers are back.

**5. Run `erasures:reconcile --remote <env>`.** It first compares and shows four numbers, and erases nothing:

| Number                                 | What to check                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| People in the ledger                   | Zero means that nobody was ever erased, or that the ledger was lost                                          |
| People to erase again                  | Should match the erasures since the restore point, from the operations log                                   |
| Erasures missing from the ledger       | Should be zero. Otherwise the ledger lost entries, and others may be missing that nothing shows: investigate |
| In the ledger but not in this database | People added after the restore point and then erased. If it is everyone, it is the wrong bucket or copy      |

Then type the number of people to erase again. An empty ledger, missing entries and no remaining admin each need a phrase of their own. The app erases 20 people per run, every five minutes.

**6. Continue only when it ends with "Every erasure in the ledger holds in the database again".** If it stops without a result, use `erasures:status`, then run it again. Repeating it is safe.

**7. Reset sign-in:** end every session and clear the admins' second factors (T0.8c).

**8. Compare once more:** run `erasures:reconcile` again. "To erase again" and "missing" must both be zero. Stop at the question by pressing Enter.

**9. Open the service:** `SERVICE_MODE` back to `open`, `pnpm generate`, merge and deploy. In the next ten minutes, check the logs for `erasure.ledger_difference`. If it appears, close the service again and repeat from step 5.

Never roll back, and never re-run an older deploy, while the service is closed (`deploy.md`).

## Audit retention purge

The audit log is append-only: triggers abort `UPDATE` and `DELETE`. A purge past the retention period is a deliberate maintenance act, never application code (the application's SQL cannot contain DROP).

1. Take a fresh export first.
2. In one maintenance session: drop the `audit_log_no_delete` trigger, delete the expired rows, then recreate the trigger exactly as in migration 0004.
3. Confirm the trigger exists again (`sqlite_master`) and record the purge in the maintainer's log.
