# Restoring a database (D-028, D-107, D-108, D-110)

How to bring an environment's database back to an earlier state. It holds no names, keys, IDs or locations, and none may be added (D-043).

> **Not yet drilled.** Both kinds of restore wait for staging (Workers Paid). Until each drill below has passed once, treat every step as unproven on Cloudflare.

## Who does what

| Step                                                     | Who                                                                                       |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Closing and opening (deploys)                            | Merged under D-112; the deploy runs as in `deploy.md`                                     |
| `data.yml` (Time Travel, migrate, fix)                   | Anyone who can dispatch it; on production, the maintainer approves                        |
| `erasures:reconcile`, `backup:import`, `break-glass:mfa` | The account holder, in their own terminal, with a D1-only token made for that run (D-106) |
| A new database, the dashboard                            | The account holder                                                                        |

## Choosing the kind

- **Time Travel:** the database still exists and the point to return to is less than 30 days old. It is quicker, and it brings back everything up to that minute.
- **An export:** the database is lost, or the point is older than 30 days. A backup is the state at 03:00 in Amman on one night, so everything after it is lost.

Tell the admins before you start. After reopening, the next night's audit digest reports one mismatch, because the log went back in time (D-109).

## The order

The order is `erasure.md` § After a restore, steps 1 to 9. This runbook fills in steps 3 and 7, and adds one step before opening.

**Before step 1, list what the restore will undo.** A restore brings back old passwords and accounts, and loses what was created since. While the database still answers, the account holder runs this in the dashboard's D1 console, with the restore point in epoch milliseconds, and keeps the result off the repository:

```sql
SELECT occurred_at, action, subject_id FROM audit_log
WHERE occurred_at > <restore point> AND action IN ('account.created', 'account.password_changed')
ORDER BY occurred_at;
```

Add any role or account-status change the admins remember since then: those actions are not recorded yet. If the database is lost, ask the admins what they changed since the backup.

### Step 3, by Time Travel

1. Steps 1 and 2 must be done, and step 2 at most **6 hours** ago: `data.yml` refuses a restore unless an erasure preview finished in that time, because that is its proof that the service is closed.
2. Actions → `data` → Run workflow on `main`: the environment, its name typed again, `time-travel`, and the restore point. It is a bookmark from the operations log (each production `data.yml` run records one before its change), or a UTC time such as `2027-01-31T14:05:00Z`.
3. On production, the maintainer approves the run.
4. Copy both bookmarks from the job summary into the operations log. **To undo the restore,** run `time-travel` again with the second one, the undo point.

### Step 3, from an export

An import needs a database that holds nothing but rows of that backup. In practice that is a new, empty database.

1. **Choose the backup:** the newest one from before the problem. Download it from the environment's backups bucket in the dashboard, or take the weekly off-platform copy. Its file stays encrypted.
   - **Note its recorded SHA-256.** For a file from the bucket, it is the object's `sha256` metadata in the dashboard. For a weekly copy, it is the one written in the operations log at download time (`backup-keys.md`). Anyone who can write to the bucket can make a valid backup with the public key, so the importer refuses a file whose SHA-256 is not the recorded one.
2. **If the database is lost,** the account holder creates a new D1 database for that environment, in the EU. Its ID goes into **both** `wrangler.jsonc` and `wrangler.jobs.jsonc`, still `closed`; merge and deploy (`deploy.md`).
3. **Migrate up to the backup's migrations:** `data.yml` → `migrate`, with `up_to` set to the number of the backup's last migration. The importer prints it after decrypting, and refuses before any Cloudflare secret if this checkout does not know it. The job confirms the database is at exactly that migration.
4. **Import:** `pnpm --filter @dar-alwaqar/api backup:import --file <backup>.age --sha256 <recorded SHA-256> --remote <env>`, on the account holder's own computer.
   - It asks for the environment's **age private key** first (hidden), from the password manager, and decrypts in memory. Nothing decrypted is written to disk.
   - It refuses a file whose SHA-256 is not the recorded one before asking for the key. Then it shows the backup's time and each table's row count.
   - Then the account ID and the D1 token (hidden), the environment's name, and `IMPORT <rows>`.
   - It must end with "Every row of the backup is in the database, and nothing else". Otherwise run the same command again: it completes the import. It refuses a database at other migrations or holding rows the backup does not.
5. Copy its operations-log line, then continue with step 4 of `erasure.md`, which applies the newer migrations.

### Step 7, the sign-in reset

Within **6 hours** of the reconciliation in step 5: `data.yml` → `fix` → `apps/api/data-fixes/closed/0001_signin_reset_after_restore.sql`.

- It ends every session and sign-in step and removes every admin's second factors and codes. Every admin sees a notice about it.
- `data.yml` runs it only while the checkout says `closed` (it is under `data-fixes/closed/`), and it refuses itself, changing nothing, if no erasure preview or reconciliation finished in the last 6 hours.
- **Run it once.** A second run while closed changes nothing, because nobody can sign in to set up a factor.

Admins then sign in with their password only to be refused. After opening (step 9), the account holder resets one admin face to face with `break-glass:mfa` (`mfa-break-glass.md`). That admin enrols, then resets each of the others from the app.

### Before step 9: repeat what the restore undid

From the list made before step 1, admins repeat each change after opening, before telling anyone the service is back: change the passwords that were changed again (or force a change at next sign-in), disable the accounts that were disabled, remove the roles that were removed, and create again the accounts that were lost. If the list is longer than ten changes, stop and ask first.

## Drills (staging only, once each, D-104 answer 14)

Record each drill's date, kind and outcome, without data, in the operations log, and attach the evidence to the T0.8c pull request.

1. **Time Travel:** close staging, run step 2, restore to a time a few minutes earlier, confirm the job summary's two bookmarks, then restore to the undo point and confirm the newer rows are back.
2. **Export:** into a new staging database, migrate up to the backup's last migration, import, and confirm. Then run the import again and confirm it changes nothing.
3. **The sign-in reset:** run it once without a recent preview and confirm it changes nothing and fails; then after step 5 and confirm every session and factor is gone and each admin has the notice. This also confirms that D1 stops a data fix at its first failing statement.
4. Then steps 8 and 9, and break-glass, as for a real restore.
