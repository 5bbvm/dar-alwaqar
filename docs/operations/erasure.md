# Erasure procedure (D-020, D-070, D-089)

This document describes **how** an erasure reaches every copy of a person's data. It contains no personal data and none may be added (D-043).

## What the application does

- An erasure (anonymise or hard delete) is one database batch: the person, every participant's rows and the audit entry change together or not at all. See D-089.
- The audit log keeps opaque IDs only, so it holds nothing that identifies the person.

## Copies outside the live database

| Copy                     | How long it holds the data  | What to do                                                                                                                     |
| ------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| D1 Time Travel           | 30 days                     | Nothing: it expires. A restore inside this window brings the person back, so re-apply erasures (below).                        |
| Nightly export (R2)      | 40 days                     | Nothing: the bucket deletes it. It is locked for 35 days and encrypted (D-108).                                                |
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

The next night's audit digest after reopening reports one mismatch, and every admin gets the "security log changed" notice: the log went back to the restore point (D-109). Tell the admins beforehand, and note it in the maintainer's log.

**1. Close the service.** Set `SERVICE_MODE` to `closed` for that environment in **both** `wrangler.jsonc` and `wrangler.jobs.jsonc` (`pnpm contract` refuses a difference), run `pnpm generate`, merge, and deploy (`deploy.md`). Check that the **whole run is green** and that the app shows the closed screen. Restore nothing before that: an open jobs Worker would copy the erased people into a backup that stays locked for 35 days.

From now until step 9, **merge nothing else:** a merge to `main` would deploy staging again.

> If a deploy is impossible, close it in the dashboard: remove the API Worker's route **and** the cron triggers of **both** Workers (`dar-alwaqar-api-<env>` and `dar-alwaqar-jobs-<env>`). Removing only the route would let the jobs run on the restored copy. A trigger change can take up to 15 minutes to reach every location: wait that long before restoring. On staging, remove only the cron triggers and keep the address: it is behind Access and holds synthetic data, and `data.yml` needs it to answer.

**2. If the database still answers, run `erasures:reconcile --remote <env>` once before restoring.** It records erasures of the last minutes that the ledger does not have yet. Here, a small number of missing entries is normal.

If you closed from the dashboard, the Worker's jobs are off and this cannot run. Then list the erased people in the dashboard's D1 console, and keep the result for step 5. The restore removes everything else that names them:

```sql
SELECT id, status, erased_at FROM people WHERE status <> 'active';
```

**Then, as the last thing before restoring, run `access:save --file <new file outside the repository> --remote <env>`.** It copies the audit log's entries about access: links, teachers, roles, disabled accounts and changed passwords. Without this copy, step 6 cannot take away again what was taken away since the restore point. The file holds IDs and no names. If you closed from the dashboard, it asks for a phrase, because nothing else proves that the service is closed. If the database no longer answers, there is no copy: use the admins' memory (`restore.md`).

**3. Restore the database:** by Time Travel or from an export, as `restore.md` describes.

**4. Bring the copy up to date:** `data.yml` → `migrate`. If you closed from the dashboard, then deploy with `SERVICE_MODE` closed in both files, **before any other change**. Check that the app answers closed and that the cron triggers of both Workers are back.

**5. Run `erasures:reconcile --remote <env>`.** It first compares and shows four numbers, and erases nothing:

| Number                                 | What to check                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| People in the ledger                   | Zero means that nobody was ever erased, or that the ledger was lost                                          |
| People to erase again                  | Should match the erasures since the restore point, from the operations log                                   |
| Erasures missing from the ledger       | Should be zero. Otherwise the ledger lost entries, and others may be missing that nothing shows: investigate |
| In the ledger but not in this database | People added after the restore point and then erased. If it is everyone, it is the wrong bucket or copy      |

A fifth number, "deleted in the ledger, only anonymised here", should be zero. The tool cannot repair it, and asks for a phrase. It asks for one too when the database knows nobody in the ledger.

If you kept a list in step 2, everyone on it must now be erased or in the ledger. Otherwise erase them by person ID right after step 9, before telling anyone that the service is back. If they are more than five, stop and ask first.

Then type the number of people to erase again. An empty ledger, missing entries and no remaining admin each need a phrase of their own. The app erases 20 people per run, every five minutes.

**6. Continue only when it ends with "Every erasure in the ledger holds in the database again" or "No difference".** If no admin remains, run `bootstrap:admin` now. If it stops without a result, use `erasures:status`, then run it again. Repeating it is safe.

**Then run `access:reapply --file <the same file> --remote <env>`.** It shows how much the restore undid, asks for a typed number, and the app takes that access away again. Go on only when it ends with `done` or `nothing` in its operations-log line. The one exception is `unfinished` with nothing listed but "still has a child or a section" or an active admin whose password was replaced. For everything it lists, see `restore.md`, § Access that a restore gives back.

**7. Reset sign-in:** within 6 hours of step 5, run the data fix `0001_signin_reset_after_restore.sql` through `data.yml`, once (`restore.md`). It ends every session and clears the admins' second factors.

**8. Compare once more:** run `erasures:reconcile` again. It must end with "No difference". If nobody was ever erased, the ledger is empty and the command asks its questions again: check that all numbers are zero, and stop by pressing Enter.

**9. Open the service:** `SERVICE_MODE` back to `open` in both files, `pnpm generate`, merge and deploy. In the next ten minutes, check the logs for `erasure.ledger_difference`. If it appears, close the service again and repeat from step 5.

Never roll back, and never re-run an older deploy, while the service is closed (`deploy.md`).

## Audit retention purge

The audit log is append-only: triggers abort `UPDATE` and `DELETE`. A purge past the retention period is a deliberate maintenance act, never application code (the application's SQL cannot contain DROP).

1. Take a fresh export first.
2. In one maintenance session: drop the `audit_log_no_delete` trigger, delete the expired rows, then recreate the trigger exactly as in migration 0004.
3. Confirm the trigger exists again (`sqlite_master`) and record the purge in the maintainer's log.
4. The next night's audit digest reports one mismatch, and every admin gets the "security log changed" notice (D-109). Tell them beforehand. A rewrite made in the same window would be masked by it, so purge only right after a night whose digest matched, and keep the session short.
