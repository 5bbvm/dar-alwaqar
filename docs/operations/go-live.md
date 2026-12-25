# Production go-live (T0.8f)

The order for bringing production up for the first time. **[holder]** marks the account holder's steps. This document holds no names, IDs or secrets, and none may be added (D-043).

**No real personal data goes in until the data-protection gate closes (D-067).** Until then, production holds one synthetic admin.

## Before starting

- The three restore drills have passed on staging (`restore.md`).
- The staging proofs passed after the last wrangler upgrade (`deploy.md`).
- One staging backup has been opened with the staging private key (`backup-keys.md`).
- The maintainer and the center director have read the incident runbook.
- **[holder]** On real Android and iOS phones, staging installs as an app and works with TalkBack and VoiceOver (D-101).
- **[holder] Decide whether the implementer gets its own GitHub identity.** Today it uses the maintainer's token, so GitHub cannot tell the two apart, and the rule that it never approves production is only procedural (D-112). A separate identity with write access to this repository only, and no place among production's reviewers, would let GitHub enforce it.

## 1. The domain [holder]

**Every passkey belongs to the exact host, `app.<domain>`, for good (D-098).** Changing it later means that everyone enrols again. Choose it as if it were permanent.

1. Register the domain, or choose one the center owns. The center should be the registrant, so that it outlives any one maintainer.
2. Turn on auto-renewal, the registrar's transfer lock, and two-factor sign-in at the registrar.
3. Add the domain to the Cloudflare account, on the Free plan, and wait until it shows as active. Create no record for `app`: the deploy does that.

## 2. The zone's settings [holder]

| Setting                                                                        | Value                                       | Why                                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------- |
| Always Use HTTPS                                                               | On                                          | No plain HTTP                                                       |
| Minimum TLS version                                                            | 1.2                                         | No old protocols                                                    |
| Web Analytics, Email Obfuscation, Rocket Loader, Bot Fight Mode's JS detection | Off                                         | They change the page and break its content policy                   |
| Rate limiting rule (the Free plan has one)                                     | Path starts with `/api/auth/`, per IP, 10 s | A brake on floods only. The app's own limits stop password guessing |

- **The rate limit stays generous:** many people share one address behind mobile networks (D-025). Start at 100 requests in 10 seconds, with the action Block.
- Cloudflare's documentation does not say whether the Free plan accepts a path prefix. If the dashboard refuses it, use the exact path `/api/auth/login` and record that here.

## 3. Money [holder]

1. Set a **budget alert** at a low amount. It sends an email and blocks nothing.
2. Turn on the usage notifications for Workers, D1 and R2.
3. Set the **Workers spending limit** well above normal use. **When it is reached, the app stops** (error 1103), backups included, until the limit is raised or the next billing period starts. It is not an exact maximum bill, and it does not cover D1 or R2.

## 4. Storage and keys [holder]

1. Create the bucket `dar-alwaqar-production-ledger`, with the jurisdiction European Union.
2. Check that `dar-alwaqar-production-backups` exists in the EU, with the 35-day lock and the 40-day deletion (`deploy.md` § The backups bucket).
3. Make the **production** backup key pair (`backup-keys.md`). It is never the staging one. Hand the sealed copy to the center director in person.

## 5. Tokens and secrets [holder]

1. Make a new deploy token for production: Workers Scripts Edit and D1 Edit, this account only, 90 days. Set it and the account ID in the `production` environment (`deploy.md` § Setting up an environment's secrets).
2. Generate the Worker's secrets with `deploy:secrets --env production`.
3. Add calendar reminders for each token's expiry.

`ANALYTICS_READ` comes after the first deploy (step 8).

## 6. The configuration

One pull request, reviewed and merged under D-112. For production only:

- `APP_ORIGIN` becomes `https://app.<domain>`;
- `routes` gets `{ "pattern": "app.<domain>", "custom_domain": true }`, and `workers_dev` stays off;
- `BACKUP_RECIPIENT` becomes the production public key.

Cloudflare creates the DNS record and the certificate at the deploy. Its documentation does not say which permission the token needs for that. If the deploy is refused for a missing permission, **stop and decide:** the token has no zone permission on purpose (D-105).

## 7. The first deploy

1. `data.yml` → `production` → `migrate`. **[holder]** Approve it, and copy the bookmark into the operations log.
2. `deploy.yml` → `production` → `deploy`. Before the approval, the implementer lists every change to the guarded paths (D-112). **[holder]** Approve it.
3. The smoke check at the end must pass. Nothing rolls back by itself.
4. **[holder]** Confirm that `workers.dev` and the preview URLs are off for both production Workers.

## 8. The first admin and the watchers

1. **[holder]** `bootstrap:admin --remote production`, with a synthetic name. Sign in on a phone, change the password, and register a passkey and the authenticator app. The empty app must open.
2. **[holder]** Set `ANALYTICS_READ` for production (`observability.md`), then deploy again.
3. **[holder]** In UptimeRobot, on the free plan, watch `https://app.<domain>/api/health` every 5 minutes, and turn on email alerts. Check that alerts really arrive with its test notification.
4. Scan `https://app.<domain>` with an external header scanner, such as Mozilla HTTP Observatory, and attach the result to the pull request.
5. The next morning, check that the 03:00 backup exists and that no notice warns about it. **[holder]** Open it with the production private key.

## 9. Close the ticket

- Every D-092 mitigation is checked, with its evidence (ROADMAP T0.8).
- The dashboard checklist in `cloudflare-account.md` is done and dated, and its token table is complete.

Deferred: HSTS `preload`, until after the pilot (D-104 answer 16).
