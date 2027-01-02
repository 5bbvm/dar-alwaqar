# Restoring a database (D-028, D-107, D-108, D-110)

How to bring an environment's database back to an earlier state. It holds no names, keys, IDs or locations, and none may be added (D-043).

> **Not yet drilled.** Both kinds of restore are drilled once the final tables exist (D-116). Until each drill below has passed once, treat every step as unproven on Cloudflare.

## Who does what

| Step                                                                                      | Who                                                                                       |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Closing and opening (deploys)                                                             | Merged under D-112; the deploy runs as in `deploy.md`                                     |
| `data.yml` (Time Travel, migrate, fix)                                                    | Anyone who can dispatch it; on production, the maintainer approves                        |
| `erasures:reconcile`, `access:save`, `access:reapply`, `backup:import`, `break-glass:mfa` | The account holder, in their own terminal, with a D1-only token made for that run (D-106) |
| A new database, the dashboard                                                             | The account holder                                                                        |

## Choosing the kind

- **Time Travel:** the database still exists and the point to return to is less than 30 days old. It is quicker, and it brings back everything up to that minute.
- **An export:** the database is lost, or the point is older than 30 days. A backup is the state at 03:00 in Amman on one night, so everything after it is lost.

Tell the admins before you start. After reopening, the next night's audit digest reports one mismatch, because the log went back in time (D-109).

## The order

The order is `erasure.md` § After a restore, steps 1 to 9. This runbook fills in steps 3 and 7, and adds one step before opening.

**Before step 1, list what the restore will undo.** A restore brings back old passwords and accounts, and loses what was created since. While the database still answers, the account holder runs this in the dashboard's D1 console, with the restore point in epoch milliseconds, and keeps the result off the repository:

```sql
SELECT occurred_at, action, subject_id, details FROM audit_log
WHERE occurred_at > <restore point> AND action IN ('account.created', 'account.password_changed', 'account.password_reset', 'account.disabled', 'account.enabled',
                     'account.role_granted', 'account.role_revoked', 'admin.roles_changed', 'admin.renamed', 'person.updated',
                     'admin.added', 'admin.reissued', 'admin.removed', 'admin.disabled', 'admin.enabled', 'mfa.break_glass',
                     'student.created', 'guardian.linked', 'guardian.unlinked',
                     'section.created', 'section.updated', 'section.schedule_changed', 'section.archived',
                     'section.teacher_assigned', 'section.teacher_removed',
                     'enrollment.started', 'enrollment.transferred', 'enrollment.ended',
                     'closure.created', 'closure.removed',
                     'class_session.added', 'class_session.cancelled', 'class_session.restored',
                     'attendance.submitted', 'attendance.corrected',
                     'evaluation.saved', 'evaluation.corrected', 'evaluation.removed', 'assignment.replaced',
                     'settings.updated')
ORDER BY occurred_at;
```

The entry of a role change names the role; a student's section change names the sections and the day, so it can be entered again as it was (the app takes a day up to 30 days back); a closure and an extra or cancelled session name their days, and the start in minutes from midnight; a session's attendance names them too, and who sent it: the teacher sends it again within 48 hours of the class, an admin at any time; a correction names the student, the session, and the status before and after; an evaluation or an assignment names the student and who wrote it, never the text, so that teacher writes it again; a closure's label, an extra session's end, a corrected name or gender and a section's hours are not in the log, only that they changed, so ask the admin who changed them. If the database is lost, ask the admins what they changed since the backup.

### Step 3, by Time Travel

1. Steps 1 and 2 must be done, and step 2 at most **6 hours** ago: `data.yml` refuses a restore unless an erasure preview finished in that time, because that is its proof that the service is closed.
2. Actions → `data` → Run workflow on `main`: the environment, its name typed again, `time-travel`, and the restore point. It is a bookmark from the operations log (each production `data.yml` run records one before its change), or a UTC time such as `2027-01-31T14:05:00Z`.
3. On production, the maintainer approves the run.
4. Copy the bookmarks from the job summary into the operations log. **To undo the restore,** run `time-travel` again with the one after "To undo, restore to". If it is refused for lack of a recent preview, run `erasures:reconcile` first and stop at its first question: the restore also took back the record of the earlier preview.

### Step 3, from an export

An import needs a database that holds nothing but rows of that backup. In practice that is a new, empty database.

1. **Choose the backup:** the newest one from before the problem. Download it from the environment's backups bucket in the dashboard, or take the weekly off-platform copy. It stays encrypted.
   - **Two formats (D-130).** `exports/v1/` holds one `.age` file per backup. `exports/v2/` holds one folder per backup: copy `manifest.json` and every `part-….age` into a new, empty folder. A folder without a manifest is an unfinished run, not a backup. If the importer says the folder holds something else, look for a hidden file the computer added, such as `desktop.ini`, and delete it from your copy.
   - **Note its recorded SHA-256.** For a backup from the bucket, it is the `sha256` metadata of the file in the dashboard, and in format 2 that of `manifest.json`. For a weekly copy, it is the one written in the operations log at download time (`backup-keys.md`). Anyone who can write to the bucket can make a valid backup with the public key, so the importer refuses a backup whose SHA-256 is not the recorded one.
2. **If the database is lost,** the account holder creates a new D1 database for that environment, in the EU. Its ID goes into **both** `wrangler.jsonc` and `wrangler.jobs.jsonc`, still `closed`; merge.
   - **On production, do not deploy yet:** the deploy refuses a database without its migrations. Deploy, still closed, after step 4 below and the `migrate` in step 4 of `erasure.md`, and only then run `erasures:reconcile`. Until that deploy, the closed Worker is still on the old database.
   - **On staging, the merge deploys by itself and applies every migration.** So only a backup whose last migration is the newest one can be imported there. For an older one, stop and ask.
3. **Migrate up to the backup's migrations:** `data.yml` → `migrate`, with `up_to` set to the number of the backup's last migration. In format 2 it is the last name under `migrations` in `manifest.json`, which needs no key (from an archive: `tar -xOf <file> manifest.json`, in Git Bash). For format 1, the importer prints it after decrypting. It refuses before any Cloudflare secret if this checkout does not know it. The job confirms the database is at exactly that migration.
4. **Import:** `pnpm --filter @dar-alwaqar/api backup:import --file <file or folder> --sha256 <recorded SHA-256> --remote <env>`, on the account holder's own computer.
   - It asks for the environment's **age private key** first (hidden), from the password manager, and decrypts in memory. For format 2 it names the fingerprint of the key it needs, which is noted in the password-manager entry (`backup-keys.md`). Nothing decrypted is written to disk.
   - It refuses a backup whose SHA-256 is not the recorded one, or with a part missing or changed, before asking for the key. Then it shows the backup's time and each table's row count.
   - Then the account ID and the D1 token (hidden), the environment's name, and `IMPORT <rows>`.
   - A backup taken between a migration and the deploy that follows it lacks the new tables. The importer names them and asks for `WITHOUT <tables>` first. Prefer another restore point if they held anything.
   - Many rows go in one request, with a short pause between requests. If it seems to stand still, Cloudflare asked it to wait, for six minutes at most. It says so: leave the window open.
   - It must end with "Every row of the backup is in the database, and nothing else". Otherwise run the same command again: it completes the import. It refuses a database at other migrations or holding rows the backup does not.
5. Copy its operations-log line, then continue with step 4 of `erasure.md`, which applies the newer migrations.

### Step 7, the sign-in reset

Within **6 hours** of the reconciliation in step 5: `data.yml` → `fix` → `apps/api/data-fixes/closed/0001_signin_reset_after_restore.sql`.

- It ends every session and sign-in step and removes every admin's second factors and codes, and every phone's push address. A phone registers again when its owner has signed in. Every admin sees a notice about it.
- `data.yml` runs it only while the checkout says `closed` (it is under `data-fixes/closed/`), and it refuses itself, changing nothing, if no erasure preview or reconciliation finished in the last 6 hours.
- **Run it once.** A second run while closed changes nothing, because nobody can sign in to set up a factor.

Admins then sign in with their password only to be refused. After opening (step 9), the account holder resets one admin face to face with `break-glass:mfa` (`mfa-break-glass.md`). That admin enrols, then resets each of the others from the app.

### Access that a restore gives back

A restore brings back access that was taken away since: a parent unlinked from a child, a removed teacher or admin, a disabled account, an old password. `access:save` (step 2) and `access:reapply` (step 6) take it away again before the service opens (D-131).

- **Only the final state counts:** someone unlinked and linked again stays linked.
- **Replaced passwords:** the old password opens nothing, and the account is disabled. After opening, an admin **resets the password first, then enables the account**, and hands over the new slip. Enabling alone is not enough. **Enable only an account that should be open:** one that was disabled on purpose stays disabled (the list made before step 1 shows those changes). A disabled account that still holds the admin role usually belongs to someone whose access was taken away. Only if they are to be an admin again does another admin enable it, and then the account holder runs `break-glass:mfa`, which gives a new password. Otherwise see "An account that lost its only role" below.
- **An active admin whose password was replaced** is named with their ID, and keeps the old password. It opens nothing until they enrol a second factor again, and then it works. So that admin **changes the password right after enrolling, before anything else.** Whoever is reset with `break-glass:mfa` gets a new password anyway.
- **An account that lost its only role** is disabled, because an account always keeps one. It still holds the old role, so **before enabling it, an admin gives it the right role and takes the old one away.** Reset its password too if it is on the list above. To find every account the app disabled here, run this in the D1 console, with the time you started `access:reapply` in epoch milliseconds: `SELECT DISTINCT subject_id FROM audit_log WHERE occurred_at > <that time> AND actor_id IS NULL AND action IN ('account.disabled', 'admin.disabled')`.
- **A copy made too late.** If `access:save` ran after the restore, its copy knows nothing of what was lost, and `access:reapply` stops and says so. While Time Travel still reaches the time before the restore: go back to it with the bookmark in the job summary, run `access:save` with a new file, and restore again. If either says that no comparison finished in the last 6 hours, run `erasures:reconcile` first and stop at its first question. Type the phrase only if you are sure that the copy was made first and that nobody changed anything after the restore point.
- **Wait for the command to end before opening.** If it says "not finished within an hour", run it again.
- **A section archived since** is open again, without its teachers. A student transferred or ended since is back in the old section, and its teacher sees them, so both are first on the list below.
- **If `access:save` says that it cannot read an entry,** nothing was saved. Do not restore: stop and ask.
- **It can be repeated.** What is already gone is counted under "Nothing to take away any more".

What it lists one by one needs a person:

| It says                                                 | What to do                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kept, because no other active admin would remain        | This person's admin access had been taken away, and every admin who came after is missing from the copy. After step 7 they cannot sign in, so nothing is open. **Stop and ask the maintainer** before opening. The usual way: `break-glass:mfa` for this person with the center's director present, who watches them add the right admin and then sees that admin remove them |
| Kept, because the person still has a child or a section | The log and the copy disagree. Note the person ID, and have an admin remove the link and the role first thing after opening. Everything else may go on                                                                                                                                                                                                                        |
| An active admin whose password was replaced since       | Nothing before opening: the run still ends well. That admin changes the password right after enrolling, before anything else                                                                                                                                                                                                                                                  |
| Refused                                                 | The text says why. Correct it and run the same command again                                                                                                                                                                                                                                                                                                                  |

**Delete the file** once the service is open and checked.

### Before step 9: repeat what else the restore undid

From the list made before step 1, admins repeat each remaining change after opening, before telling anyone the service is back: first enter transfers and endings again and archive the sections that were archived, then create again the accounts that were lost, link the parents and assign the teachers who were added, enter the sections' hours, then the closures, then the extra and cancelled sessions (new hours remove a cancellation whose time they drop), and check the center's phone and group link. Access that was taken away is already gone again, by `access:reapply`. If the database was lost there was no copy, so the admins' memory is the only source for that too: disable the accounts, remove the roles, links and teachers, and reset the passwords they remember. If the list is longer than ten changes, stop and ask first.

## Drills (staging only, once each, D-104 answer 14)

They run after the security assessment's fixes, on the tables that go live (D-116). If a migration changes a table after that and before launch, repeat session 2. The first data fix of session 1 step 1 (`0006`), and opening one backup, are done earlier.

Two sessions. Record each drill's date, kind and outcome, without data, in the operations log, and attach the evidence to the T0.8c pull request. **[holder]** marks the account holder's steps in their own terminal or the dashboard; the rest are merges and `data.yml` runs.

Close staging only after that night's backup: a closed service writes none. While it is closed, merge nothing else, never re-run an older `ci` run (it would deploy its own commit, which says `open`), and let each run finish before starting the next.

The next audit digest should match after both sessions, because each restore goes back to a point after the last digest. The mismatch that `erasure.md` announces is for older restore points.

### Session 1: Time Travel, the erasure and the sign-in reset

1. **Before closing,** run two data fixes. `apps/api/data-fixes/staging/0006_stops_at_first_failure.sql` **must fail** with "malformed JSON"; **[holder]** in the D1 console, `SELECT count(*) FROM retired_login_codes WHERE code = '00000006'` must give 0, which proves that a failed fix leaves nothing behind. Then `apps/api/data-fixes/staging/0005_synthetic_erasure_subject.sql` must succeed. It adds a synthetic person for this drill only; the smoke suite's member (`0001`) must never be erased. Wait two minutes, note the UTC time as the **restore point**, and wait two more.
2. **[holder]** In the app, as the drill's admin: unlink one synthetic parent from a child, and reset one synthetic parent's password. Both are after the restore point. Then erase the first person with `erase:person --remote staging` (person ID `5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a02`, `anonymise`). The name shown must end with «للمسح». Wait for the result.
3. Close staging (`erasure.md` step 1). The smoke test must say "the service is closed".
4. **The reset must refuse itself:** run `apps/api/data-fixes/closed/0001_signin_reset_after_restore.sql` now, before any preview. It must fail with "malformed JSON". **[holder]** In the D1 console, `SELECT count(*) FROM mfa_state WHERE phase = 'active'` gives the same number as before the run.
5. **[holder]** Run `erasures:reconcile --remote staging`. It must find no difference. Then run `access:save`, with a new file outside the repository.
6. Run `time-travel` with the restore point. Copy the bookmarks from the job summary. **[holder]** In the console, the person's `status` is `active` again.
7. **Undo it.** **[holder]** Run `erasures:reconcile` and press Enter at its first question: it must show one person to erase again, then say "Not confirmed". Then run `time-travel` with the bookmark after "To undo, restore to". **[holder]** The person's `status` is `anonymised` again: the newer rows are back.
8. **Restore again,** with the restore point, and run `migrate`. If the restore is refused because step 5 is more than 6 hours ago, run `erasures:reconcile` first: it says "No difference".
9. **[holder]** Run `erasures:reconcile` and let it erase the one person. It must end with "Every erasure in the ledger holds in the database again". Then run `access:reapply` with the file. It must show the link and the password, end with `done`, and when run again count two under "Nothing to take away any more".
10. Run the sign-in reset again. It must succeed. **[holder]** In the console, `sessions`, `mfa_codes` and `mfa_passkeys` are empty, and `audit_log` has one `mfa.cleared_after_restore` entry per admin.
11. **[holder]** Run `erasures:reconcile`: "No difference".
12. Open staging. **The smoke test's sign-in must fail,** because the CI admin has no second factor: that is the expected result. **[holder]** Run `break-glass:mfa --remote staging` for that admin, enrol again, set the new password and app secret in `staging-smoke` (`cloudflare-account.md`), wait a minute (an app code works only once), then use "Re-run failed jobs" on that run. It must pass. Merge nothing until it does.

### Session 2: the export

**Before it:** at least one nightly backup was made after session 1 reopened, so that it knows the erased person, and its last migration is still the newest one.

1. **[holder]** Download the newest backup and note its recorded SHA-256. Create a new D1 database for staging, in the EU, under a new name. Keep the old one until the end.
2. Close staging with the new database's ID and name in both Wrangler files, and the name in `cloudflare-account.md`. The deploy applies every migration to it.
3. Run `migrate` with `up_to` set to the backup's last migration. It changes nothing here, so record that `up_to` was not proven on an older backup.
4. **[holder]** Run `backup:import`. It must end with "Every row of the backup is in the database, and nothing else". **Run it again:** it must say the same and change nothing.
5. Continue with `erasure.md` from step 4, as for a real restore, and open staging. The CI admin needs break-glass again.
6. **[holder]** Once the smoke test and the next night's backup have passed, delete the old database.

**If session 2 fails,** merge the old database's ID and name back, with `open`. The old database is untouched, and the smoke test's sign-in still works there, unless the `staging-smoke` secrets were already changed in step 5.
