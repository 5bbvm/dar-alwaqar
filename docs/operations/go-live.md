# Production go-live (T0.8f)

The order for bringing production up for the first time. **[holder]** marks the account holder's steps. This document holds no names, IDs or secrets, and none may be added (D-043).

**No real personal data goes in until the data-protection gate closes (D-067).** Until then, production holds one synthetic admin.

## Before starting

- The security gate has passed (ROADMAP Phase 3), and the restore drills after it, on the final tables (`restore.md`, D-116). The domain (step 1) may be registered earlier.
- The staging proofs passed after the last wrangler upgrade (`deploy.md`).
- One staging backup has been opened with the staging private key (`backup-keys.md`).
- The incident runbook (`incident.md`, D-104 answer 17) is written, read by the maintainer and the center director, and merged.
- **[holder]** On real Android and iOS phones, staging installs as an app (D-101), and TalkBack and VoiceOver work on three flows: sign-in with the password change, the teacher's attendance, and the parent's history and inbox (D-116).
- **[holder] Give the implementer its own GitHub identity** (required before real data, D-116). Today it uses the maintainer's token, so GitHub cannot tell the two apart, and the rule that it never approves production is only procedural (D-112). A separate identity with write access to this repository only, and no place among production's reviewers, would let GitHub enforce it.

## 1. The domain [holder]

**Every passkey belongs to the exact host, `app.<domain>`, for good (D-098).** Changing it later means that everyone enrols again. Choose it as if it were permanent.

1. Register the domain through Cloudflare Registrar, with the center as the registrant (D-104 answer 1). Using a domain the center already owns would need a new decision.
2. Turn on auto-renewal, the registrar's transfer lock, and two-factor sign-in at the registrar.
3. Add the domain to the Cloudflare account, on the Free plan, and wait until it shows as active. Create no record for `app`: the deploy does that, and **it replaces an existing `app` record without asking**. If the domain was used before, check first that `app` is free.
4. If the domain sends no email, publish an SPF record `v=spf1 -all` and a DMARC record with `p=reject`, so that nobody can send email in the center's name.

## 2. The zone's settings [holder]

| Setting                                         | Value                                       | Why                                                                                                          |
| ----------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Always Use HTTPS                                | On                                          | No plain HTTP                                                                                                |
| Minimum TLS version                             | 1.2                                         | No old protocols                                                                                             |
| Web Analytics, Email Obfuscation, Rocket Loader | Off                                         | They change the page and break its content policy                                                            |
| Bot Fight Mode, all of it                       | Off                                         | Its script detection cannot be turned off alone, and it can challenge the smoke check and the uptime monitor |
| Rate limiting rule (the Free plan has one)      | Path starts with `/api/auth/`, per IP, 10 s | A brake on floods only. The app's own limits stop password guessing                                          |

- **The rate limit stays generous:** many people share one address behind mobile networks (D-025). Start at 100 requests in 10 seconds, with the action Block.
- Cloudflare's documentation does not say whether the Free plan accepts a path prefix. If the dashboard refuses it, stop and ask: the exact path `/api/auth/login` covers less than D-033 decided.

## 3. Money [holder]

1. Set a **budget alert** at a low amount. It sends an email and blocks nothing.
2. Turn on the usage notifications for Workers, D1 and R2.
3. Set the **Workers spending limit** well above normal use. **When it is reached, the API and every scheduled job stop** (error 1103), backups included, until the limit is raised or the next billing period starts. It covers the whole account, so staging can use it up and stop production. It is not an exact maximum bill, and it does not cover D1 or R2.

## 4. Storage and keys [holder]

1. Create the bucket `dar-alwaqar-production-ledger`, with the jurisdiction European Union.
2. Check that `dar-alwaqar-production-backups` exists in the EU, with the 35-day lock and the 40-day deletion (`deploy.md` § The backups bucket).
3. Make the **production** backup key pair (`backup-keys.md`). It is never the staging one. Hand the sealed copy to the center director in person.

## 5. Tokens and secrets [holder]

1. Make a new deploy token for production: Workers Scripts Edit and D1 Edit, this account only, 90 days. Set it and the account ID in the `production` environment (`deploy.md` § Setting up an environment's secrets).
2. Generate the Worker's secrets with `deploy:secrets --env production`.
3. Add `NOTES_KEYS`, then `VAPID_PRIVATE_KEY`, with `--only` (`deploy.md` § One more secret for an environment in use). Make the sealed copy of `NOTES_KEYS` and hand it to the center director in person (`notes-keys.md`).
4. Add calendar reminders for each token's expiry.

`ANALYTICS_READ` comes after the first deploy (step 8).

## 6. The configuration

One pull request, reviewed and merged under D-112. For production only:

- `APP_ORIGIN` becomes `https://app.<domain>`;
- `routes` gets `{ "pattern": "app.<domain>", "custom_domain": true }`, and `workers_dev` stays off;
- `BACKUP_RECIPIENT` becomes the production public key.

Run `pnpm generate` afterwards. The reviewer checks that the route's host is the host of `APP_ORIGIN`: the deploy check only counts routes.

Cloudflare creates the DNS record and the certificate at the deploy. Its API reference lists the token's Workers Scripts permission for that, and no zone permission, but this is not proven with wrangler. If the deploy is refused for a missing permission, **stop and decide:** the token has no zone permission on purpose (D-105). The API Worker is then already uploaded, and its scheduled jobs may run, but no address reaches it, and there are no backups yet.

## 7. The first deploy

1. `data.yml` → `production` → `migrate`. **[holder]** Approve it, and copy the bookmark into the operations log.
2. `deploy.yml` → `production` → `deploy`. Before the approval, the implementer lists the guarded paths (D-112). There is no earlier production deploy, so the list covers them all as they stand. **[holder]** Approve it.
3. The smoke check at the end must pass. It asks for a wrong page again for a minute, but fails at once when an address does not answer, and the new DNS record and certificate may need a few minutes, so a first failure is likely. Wait until `https://app.<domain>/api/health` answers in a browser, then use "Re-run failed jobs". If it still fails, fix it with a new change, or **[holder]** remove the custom domain in the dashboard. **Do not use rollback:** there is no earlier version.
4. **[holder]** Confirm that `workers.dev` and the preview URLs are off for both production Workers.

## 8. The first admin and the watchers

1. **[holder]** `bootstrap:admin --remote production`, with a synthetic name. Sign in on a phone, change the password, and register a passkey and the authenticator app. The empty app must open.
2. **[holder]** Set `ANALYTICS_READ` for production (`observability.md`), then deploy again. Until then, the notice that error alerts stopped is expected.
3. **[holder]** In UptimeRobot, on the free plan, watch `https://app.<domain>/api/health` every 5 minutes, and turn on email alerts. Check that alerts really arrive with its test notification.
4. Scan `https://app.<domain>` with an external header scanner, such as Mozilla HTTP Observatory, and check that `http://` redirects to `https://` and that TLS 1.1 is refused. Publicly record only pass or fail and the date. The reports stay in the local `security-reports/` folder (D-037).
5. The next morning, check that the 03:00 backup exists and that no notice warns about it. **[holder]** Check that the configured public key matches the private one (`backup-keys.md` § Verification). Production backups are not opened as a routine check.

## 9. Close the ticket

- Every D-092 mitigation is checked, with its evidence (ROADMAP T0.8).
- The dashboard checklist in `cloudflare-account.md` is done and dated, and its token table is complete.

## After the data-protection gate

Production has first run on synthetic data for at least three nights, with its backups, audit digest, alerts and uptime check seen to work (D-116). Once the whole gate of ROADMAP Phase 3 is met, one section uses it for about a week, and then everyone.

The synthetic admin is erased with `erase:person`, typing the phrase that accepts having no admin, and `bootstrap:admin` creates the first real one (D-104 answer 2).

Deferred: HSTS `preload`, until after the pilot (D-104 answer 16).
