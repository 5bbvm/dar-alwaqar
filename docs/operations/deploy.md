# Deploying, rolling back and changing data (D-092, D-104, D-105)

Every change to a deployed environment goes through one of three workflows. Nothing deploys from a developer computer. The only local commands that touch a deployed database are the account holder's operator commands (D-104).

| What                     | Workflow                                                      | Started by                                                             | Approval                                |
| ------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------- |
| Staging deploy           | `ci.yml` (`build-staging`, `deploy-staging`, `staging-smoke`) | Every push to `main` whose `check` passes                              | None                                    |
| Production deploy        | `deploy.yml`, action `deploy`, typed `production`             | The maintainer                                                         | The `production` environment's reviewer |
| Production rollback      | `deploy.yml`, action `rollback`, typed `production`           | The maintainer                                                         | The `production` environment's reviewer |
| Staging proofs           | `deploy.yml`, action `staging-proofs`, typed `staging`        | The implementer or the maintainer                                      | None                                    |
| Migrations or a data fix | `data.yml`, the environment's name typed again                | Staging: the implementer or the maintainer. Production: the maintainer | Production only                         |

Every job that holds a Cloudflare token follows D-105's rules, and `scripts/deploy/lib/workflow-policy.test.ts` asserts them. Never add a Cloudflare secret at repository or organisation level: a workflow dispatched from any branch could read it. They live only in the `staging` and `production` environments, which allow `main` only and have no admin bypass. `staging-smoke` has the same limits, and holds only the smoke credentials.

## The staging deploy

It runs after `check` on every push to `main`:

1. `build-staging` builds the web app and the bundles of both Workers (the API and the jobs Worker, D-108) with no secrets. It writes `deploy-manifest.json` and uploads the artifact, which is kept for 7 days.
2. `deploy-staging`, holding the staging token, then:
   1. installs only the pinned wrangler;
   2. checks the artifact against its allowlist;
   3. reads the targets from the checked-out `wrangler.jsonc` and `wrangler.jobs.jsonc`;
   4. requires Cloudflare Access if staging is reachable;
   5. applies the migrations and counts the breached-password list;
   6. writes the secrets file, deploys the API, checks again that Cloudflare Access answers, deploys the jobs Worker, and removes the file;
   7. confirms that no top-level `dar-alwaqar-api` or `dar-alwaqar-jobs` Worker exists.

Staging is reachable (`workers_dev: true`), so the blocklist count and both Access checks are enforced. The checks ask for the page and for one API route, without credentials.

3. `staging-smoke` then checks the live app through Access as the synthetic CI admin. It holds no Cloudflare token and installs no package. It checks:
   - the security headers, and that `index.html` and the fallback page are byte-identical to the build. Cloudflare may still serve the version before the deploy, so a wrong page is asked for again for up to a minute, and then the API too. A page that is wrong only some of the time can pass: "wrong at first" in the log is the sign;
   - sign-in with the password and the app code, the cookies' attributes, and sign-out;
   - that resetting someone who is not an admin is refused with "not found", which proves the API recognises the remote database's own error text (D-095).

**If `staging-smoke` fails,** the commit cannot go to production. The log names the check and the answer, never a value:

| The log says                                                                     | Likely cause                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "redirected", or "/api/health answered 403, not 200" followed by missing headers | The Access service token expired, or its policy is missing, not attached to the application, or not "Service Auth".                                                                                                      |
| "sign-in: answered 401" or "second factor: … 401"                                | The CI admin's password or app secret changed. Update the environment's secrets.                                                                                                                                         |
| "answered 429 too_many_attempts"                                                 | Runs with an old password or app secret used up the attempts. Fix the secret first, wait up to an hour, then re-run once.                                                                                                |
| "reset of a member with no role: answered 500"                                   | The remote error text differs from the one the API expects. **Stop and report it** (D-095).                                                                                                                              |
| "the service should be open" or "should be closed"                               | The live version is not the one this run deployed, or `SERVICE_MODE` was changed in the dashboard. Deploy again.                                                                                                         |
| "differs from the build"                                                         | For more than a minute, the page was not this build's: an older version is still served, or something changes the page on its way. Re-run the job once; if it fails again, check the Worker's settings in the dashboard. |

Wait a minute before re-running the job: one app code is accepted only once.

### If the Access check after a deploy fails

Follow this too if the deploy job was cancelled or stopped during or after the deploy step, so that this check never ran.

Staging may be open to the internet. Act at once, in this order:

1. The account holder turns off the Worker's `workers.dev` address in the Cloudflare dashboard (the Worker `dar-alwaqar-api-staging` → Settings → Domains & Routes).
2. Check that no `ci` run on `main` is in its `deploy-staging` job. A deploy turns the address back on, so wait for that job or cancel it, then look again that the address is off.
3. Merge nothing to `main` until this is fixed.
4. Find out why Access did not answer, fix it, turn the address on again, check it in a private window, then re-run the failed job.
5. If Access cannot be repaired, merge a change that sets staging's `workers_dev` to false and its `APP_ORIGIN` back to the placeholder. With nothing to reach, the deploy does not ask Access. The same change must remove the `staging-smoke` job and its entry in `workflow-policy.ts`: otherwise the suite fails, `ci` stays red, and nothing can go to production.

Staging holds synthetic data only (D-067), so this exposes the app, not people.

**A failed staging deploy fails that commit's `ci` run,** so the commit cannot go to production. Fix it on a new pull request, or re-run the failed jobs once the cause is gone.

## A production deploy

1. Check that `ci` passed on `main` for the commit you want to ship. Its staging deploy is part of `ci`.
2. If the release has migrations, run `data.yml` → `production` → `migrate` first (below), and finish the deploy before the next 03:00 backup: until then a backup lacks the new tables. The deploy refuses while a migration is pending, and also when the database has a migration the code does not know.
3. Actions → `deploy` → Run workflow on `main`. Choose action `deploy`, and type `production`.
4. `verify` checks the inputs, and that `ci` succeeded on a push to `main` for this exact commit.
5. Approve the `deploy-production` job when GitHub asks.
6. The job then checks the artifact, reads the target, checks the migrations and the blocklist (enforced), deploys the API and then the jobs Worker, and runs the detective check and the smoke check:
   - `/api/health` answers 200;
   - a protected route answers 401, or 503 while the service is closed (D-107);
   - the exact security headers are present;
   - `index.html` is byte-identical to the build. A wrong page is asked for again for up to a minute, as on staging.

**If the smoke check fails, roll back** (next section). Nothing rolls back automatically.

## A production rollback

Actions → `deploy` → Run workflow on `main`. Choose action `rollback`, type `production`, and approve the job. It runs `wrangler rollback` to the previous version, then the smoke check without the hash (the older `index.html` differs).

**A rollback is refused while the service is closed** (D-107), in the checkout or live. Going back could open it before the erasures are repeated.

- **Never roll back across a change of mode:** after reopening, the previous version is the closed one.
- **While closed, never re-run an older deploy or rollback run.** It uses its own old commit, which says open. Always start a new run.
- **After a rollback across a change of the schedules,** compare the Worker's cron triggers in the dashboard with `triggers` in that version's `wrangler.jsonc`. The rollback may leave the newer ones. The log line `job.unknown_schedule` shows such a leftover.

- **After a rollback to a version from before the evaluations (migration 0018), erase nobody** until the newer version runs again. The older one does not know the two tables: it would record the erasure as done and leave the teachers' texts. An evaluated student cannot be marked absent meanwhile.
- **After a rollback to a version from before the inbox (migration 0019),** nothing new reaches it, and what happened meanwhile is not announced later. Unlinking and erasing still remove the notices, because the database does it. Only the notice of an evaluation that is removed meanwhile stays: it announces something that is not there any more, and says nothing else.
- **Never roll back across a change of `NOTES_KEYS`** once its job has moved texts: the previous version has the old keys, and cannot read what was moved. Fix forward.

**A rollback moves only the API.** Fix the jobs Worker forward with a new deploy (D-108).

**Otherwise, going back one version is safe:** migrations are expand/contract, so the previous release works with the current schema. To go further back, first check every migration in between. If any of them contracted the schema, do not roll back: fix forward instead.

## Migrations and data fixes

**Data fixes** are SQL files in `apps/api/data-fixes/`, reviewed and merged like any change (see that folder's README). Fixes in `staging/` never run on production.

To run a migration or a fix: Actions → `data` → Run workflow on `main`. Choose the environment, type its name again, then choose `migrate`, or `fix` with the fix file's path. Every `migrate` ends by confirming that no migration is pending.

Two more inputs exist for restores only (`restore.md`, D-110), and both refuse unless the checkout says `closed`: `migrate` with `up_to` stops at an older migration, for a new database that an older backup goes into; `time-travel` with a restore point (a bookmark, or a UTC time within 30 days) restores the database, and also needs an erasure preview that finished in the last 6 hours.

On staging, the job first requires Cloudflare Access once staging is reachable, and records a Time Travel bookmark before the change. On production, `ci` must have passed on `main` for the commit, and after you approve the job, it first takes a D1 Time Travel bookmark and writes it to the job summary. **Copy the bookmark into the operations log right away:** job summaries expire, and D-092 keeps the bookmark with the deploy record. It is the restore point if the change goes wrong.

### Proving the audit log's triggers on staging

Once, after the first staging deploy, and in this order (D-093, D-106):

1. Run the fix `apps/api/data-fixes/staging/0001_synthetic_member.sql`. It must succeed.
2. Run `0002_audit_update_refused.sql`, `0003_audit_delete_refused.sql` and `0004_audit_replace_refused.sql` from the same folder, one at a time. **All three must fail,** and the log must show exactly `audit_log is append-only`.

A green run means that a trigger is missing on the remote database, or that step 1 was not applied. Any other error (an expired token, a wrong path) proves nothing. In both cases stop and investigate.

## The staging proofs

Run this once after the first staging deploy, and again after every wrangler upgrade: Actions → `deploy` → `staging-proofs`, typing `staging` in small letters. It expects one specific refusal; any other outcome fails the job.

- **A version upload with an invalid `APP_ORIGIN` must be refused** at startup (D-058). A version upload never changes what is served.
- **Then no top-level Worker may exist** (D-093), as after every staging deploy.

That a deploy without `--env` is refused is proven by `pnpm check`, against a stub and never against Cloudflare (D-115).

Read the run's log yourself before attaching it as evidence.

## Concurrency

Each environment has one group, `deploy-staging` or `deploy-production`, shared by its deploys and its `data.yml` jobs. A data change therefore never runs during a deploy, and the reverse.

GitHub keeps **only one pending run per group:** a newer queued run cancels an older queued one, and a running job is never cancelled.

- **A cancelled staging deploy** leaves that commit's `ci` run failed. Re-run its jobs before shipping that commit to production.
- **A cancelled `data.yml` run** is simply dispatched again.

## Setting up an environment's secrets

These steps run on the account holder's computer, never in CI or an agent's terminal.

1. Create the environment's deploy token (`cloudflare-account.md`, §Tokens). Set it, and the account ID, with `gh secret set CLOUDFLARE_API_TOKEN --env <env>` and `gh secret set CLOUDFLARE_ACCOUNT_ID --env <env>`, which prompt with the input hidden. Then clear the clipboard history.
2. Generate the Worker's secrets once: `pnpm --filter @dar-alwaqar/api deploy:secrets --env <env> --vault <bw|op> --repo <owner/name>`.
   - It needs `gh` signed in, and Bitwarden unlocked or 1Password signed in.
   - It refuses if any of the three secrets already exists in that environment. A second run would replace the MFA keys and make every stored TOTP secret and recovery code unusable. To change them, follow `mfa-keys.md`.
   - It stores the entry in the password manager first, then sets each GitHub secret from stdin. It prints names only.
   - If it fails partway, it names the secrets already set and the one that was not confirmed, which may be set too: the answer can be lost after GitHub stored it. Look with `gh secret list --env <env>`, and delete all of this run's secrets there. **Only when none of them is left,** delete that run's password-manager entry (its title carries the run's time) and run it again. Nothing has used them yet. Never delete the entry of a secret that exists: GitHub never shows it again.

3. Add `NOTES_KEYS`, then `VAPID_PRIVATE_KEY`, with `--only`, as below: nothing can be deployed without them. For production, then make the sealed copy of `NOTES_KEYS` (`notes-keys.md`).

### One more secret for an environment in use

A later feature can need a secret of its own: `NOTES_KEYS` for the teachers' notes, and `VAPID_PRIVATE_KEY` for the phone notifications. Nothing can be deployed without the first since T2.4, and without the second since T3.2. Add one at a time:

`pnpm --filter @dar-alwaqar/api deploy:secrets --env <env> --vault <bw|op> --repo <owner/name> --only <name>`

- It refuses if that secret exists, and touches no other. Then check that the password manager holds its entry. Nothing is deployed.
- It makes a password-manager entry of its own, then sets the GitHub secret. If setting it is not confirmed, **keep the entry** and look with `gh secret list --env <env>`. If the secret is there, the entry holds its value, and the run succeeded after all. For `NOTES_KEYS` on production, the sealed copy is still to be made. Only if it is not there, delete the entry and run it again.
- For `VAPID_PRIVATE_KEY` it also prints the public key and keeps it in the same entry. That one is not secret, and nothing needs it: the Worker derives it from the private key (D-143).

## The backups bucket

Create it once per environment, **before the first deploy that needs it:** in the dashboard, R2 → Create bucket, with the jurisdiction **European Union**. The names are `dar-alwaqar-staging-backups` and `dar-alwaqar-production-backups`. Then, in the bucket's settings:

1. add a **bucket lock rule** for all objects, with a retention of **35 days**;
2. add an **object lifecycle rule** for all objects that deletes them after **40 days**.

Never make a bucket public. Then make the key pair (`backup-keys.md`) and commit the public key as `BACKUP_RECIPIENT`.

These log lines need attention:

| Log event                     | What it means                                                                                                                                                                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backup.stale`                | The newest backup is missing or older than 36 hours. Look at the jobs Worker's logs, and at its cron events and metrics in the dashboard: a run stopped for CPU or memory leaves no log line. Normal in the first days of a new environment, and on the first check after the service reopens |
| `job.failed`, `backup.export` | That night's backup was not written: no key, an unreadable database, or writes during all three attempts (`backup.attempt_failed` names each error). The admins are told at once                                                                                                              |
| `backup.incomplete`           | The backup was written, but a table is not classified, a listed table has other columns, or a value could not be restored. Change `modules/backup/model/format.ts`                                                                                                                            |
| `backup.download_broken`      | A download stopped before its end: the admin went away or cancelled, or a part could not be read                                                                                                                                                                                              |

The error alerts, the audit digest and the web app's reports have their own runbook: `observability.md`. It includes the read token each environment needs (`ANALYTICS_READ`, an optional secret: without it the admins get the "error alerts stopped" notice once a day).

## Recovery

| Symptom                                          | What to do                                                                                                                                                                                                            |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Pending migrations" on a production deploy      | Run `data.yml` → `production` → `migrate`, then dispatch the deploy again.                                                                                                                                            |
| "Applied migrations the code does not know"      | The database is ahead of the code. Deploy the commit that holds them. Never delete migration rows.                                                                                                                    |
| The blocklist count is zero where it is enforced | Load the list (the `blocklist` command, D-076), then deploy again.                                                                                                                                                    |
| The detective check finds a top-level Worker     | Stop deploying. Our top-level configuration gives it no address and no real database, but check in the dashboard that it has no code, address, bindings or cron triggers. Only the maintainer decides on deleting it. |
| The Access check fails on staging                | Stop, and follow "If the Access check after a deploy fails" above.                                                                                                                                                    |
| A token expired (90 days)                        | Create a new token with the same permissions, set it with `gh secret set`, and revoke the old one.                                                                                                                    |
