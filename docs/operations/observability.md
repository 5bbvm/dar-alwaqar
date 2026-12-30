# Observability runbook (D-109)

What the service watches, what reaches the admins, and what the account holder does about it. This document contains no account IDs, tokens or names, and none may be added (D-043).

## What reaches the admins

Every admin sees these as security notices, at most once a day each:

| Notice                                     | Raised when                                                                                       | First step                                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Repeated errors in the system              | 10 or more server errors (API requests and jobs) in the last hour. The web app's count is detail. | Workers Logs: filter `event = request_failed` or `job.failed` over that hour. The `errorName`, `route` and `frames` show where.   |
| No recent backup (`backup_missing`)        | That night's backup failed three times, or the newest one is older than 36 hours                  | `deploy.md` → the backups bucket, the `backup.stale` row                                                                          |
| Security log changed (`audit_digest`)      | That night's digest did not match the log, or no digest was written for 36 hours                  | Below, "A digest mismatch"                                                                                                        |
| Erased account returned (`erasure_ledger`) | Someone in the erasure ledger is active while the service is open                                 | Close the service and follow `erasure.md` → "After a restore". This is also how a reconciliation forgotten before reopening shows |
| Error alerts stopped (`alerting`)          | The error counts could not be read, twice in one run (one retry), or `ANALYTICS_READ` is unset    | Below, "The alert cannot read the counts"                                                                                         |

## Log events

| Log event               | What it means                                                                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `errors.burst`          | The error threshold was reached: `server` and `app` are the counts of the last hour                                                                             |
| `errors.unreadable`     | `reason: unset`, the secret is missing; `reason: failed`, Cloudflare's SQL API did not answer, or answered badly                                                |
| `audit.digest_written`  | The night's digest, with `check` (`first` or `match`), the rows covered and the last row ID. A warning past 30,000 rows in the log: plan the paged read (D-109) |
| `audit.digest_mismatch` | The chain did not verify; a new one started over the whole log                                                                                                  |
| `audit.digest_alert`    | The daily check found a mismatch (`mismatch: true`) or no recent digest (`missing: true`)                                                                       |
| `browser.error`         | The web app reported an error: kind, name, screen family and release. `kind: network` is a dropped connection only                                              |
| `browser.vitals`        | One page view's LCP, INP and CLS, with the screen family and `phone` or `other`                                                                                 |

## Before the first deploy

Analytics Engine must be enabled once for the Cloudflare account, in the dashboard, by the account holder. Otherwise the deploy is refused with code 10089, and the version before it stays live.

## Setting up the read token

Once per environment, on the account holder's computer, after the environment's first deploy:

1. In the Cloudflare dashboard, create an account API token with one permission, **Account Analytics: Read**, for this account only, with no IP restriction (Workers call from Cloudflare's own addresses). Name it after the environment.
2. Run `gh secret set ANALYTICS_READ --env <env>` and paste `<account ID>:<token>` at the hidden prompt. The account ID is the 32-character one in the dashboard. Then clear the clipboard history.
3. Run the environment's deploy, which sets the Worker secret from it. The next run of the alert job, within five minutes, reads the counts. The `alerting` notice stops after its day.

To rotate it, make the new token, repeat steps 2 and 3, then delete the old token. A malformed value stops the Worker loading (`config_invalid`, path `ANALYTICS_READ`, never the value).

## The alert cannot read the counts

- `reason: unset`: set the token (above).
- `reason: failed`: look at Cloudflare's status page for Analytics Engine. If that is fine, the token may have been deleted or have expired: make a new one.
- While this lasts, server errors still go to Workers Logs. Only the notice is missing.

## A digest mismatch

Each night's digest covers the whole security log up to its last row (`allSha256`), so a mismatch means a row that existed the night before has changed since (D-109). A mismatch is expected once after a restore, or after an audit retention purge (`erasure.md`). Otherwise, treat it as a possible incident (the incident runbook, `incident.md`, T0.8f):

1. Do not restore or purge anything until the comparison below is done.
2. Take the newest off-platform backup from before the mismatch, and the one after it.
3. For each, run this. The recorded SHA-256 is the one in the operations log. The command refuses any other backup, asks for the environment's age private key with hidden input, and decrypts in memory:

   ```sh
   pnpm --filter @dar-alwaqar/api audit:digest --file <backup> --sha256 <recorded SHA-256> --up-to <N>
   ```

   Use the same `<N>` for both: the `lastId` of the older one.
4. Equal hashes: the rows up to `<N>` are as they were, and the change is in later rows. Different hashes: an old row was rewritten between the two backups.
5. To compare a backup with a digest object in the bucket, use that object's `lastId` as `<N>`: the output's `sha256` must equal the object's `allSha256`. To recompute the object's own `sha256`, add `--after <fromId> --prev <prev>` from the object.
6. Close the terminal.

## The web app's vitals

The p75 of each vital, per screen family and device class, comes from Workers Logs' Query Builder over `browser.vitals`. Until staging runs, this is proven locally only.
