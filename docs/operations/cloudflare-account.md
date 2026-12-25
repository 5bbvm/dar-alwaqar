# The Cloudflare account (D-092)

Staging and production share one Cloudflare account. This document lists what lives there, the tokens, and what the account holder does in the dashboard. It holds no IDs, emails or secrets, and none may be added (D-036, D-043).

## Resources

| Resource           | Staging                       | Production                       |
| ------------------ | ----------------------------- | -------------------------------- |
| Worker             | `dar-alwaqar-api-staging`     | `dar-alwaqar-api-production`     |
| Jobs Worker        | `dar-alwaqar-jobs-staging`    | `dar-alwaqar-jobs-production`    |
| D1 (`eu`)          | `dar-alwaqar-staging`         | `dar-alwaqar-production`         |
| R2, files (`eu`)   | `dar-alwaqar-staging-files`   | `dar-alwaqar-production-files`   |
| R2, backups (`eu`) | `dar-alwaqar-staging-backups` | `dar-alwaqar-production-backups` |
| R2, ledger (`eu`)  | `dar-alwaqar-staging-ledger`  | `dar-alwaqar-production-ledger`  |
| Served from        | `workers.dev`, behind Access  | the custom domain only           |

- The account holder creates every database and bucket as `eu` and verifies it. Production's ledger bucket is created at go-live (`go-live.md`).
- The account holder creates resources, with every command pinned to the account through `CLOUDFLARE_ACCOUNT_ID` (D-071). The implementer never holds a token.
- The account ID lives in GitHub environment variables and in the holder's shell, never in the repository.
- The account also holds another project of the holder's, which runs only locally. The holder accepted this (D-106). If that project is ever deployed here, revisit D-092: every Workers and D1 token reaches the whole account.

## Putting staging behind Access, once

The account holder does this in the dashboard, after a staging deploy has created the Worker and **before** merging the change that sets `workers_dev: true`. Merge nothing else to `main` meanwhile.

1. Do not run `bootstrap:admin --remote staging` until step 6 is green.
2. Check in the last staging deploy's log that the breached-password count is not zero.
3. Open the Worker `dar-alwaqar-api-staging` → Settings → Domains & Routes. Enable the `workers.dev` address, then enable Cloudflare Access for it straight away. Confirm that preview URLs show as disabled.
4. Limit the Access policy to the people who test staging, by their own email addresses. Add no bypass rule, and cover the whole host, not a path.
5. Open the staging address in a private window. Only Access's sign-in page may appear. Open the same address with `/api/health` added: it must ask for the sign-in too.
6. Merge the change. The deploy checks Access before and after.

Between enabling the address and enabling Access, staging is briefly open. At that point it has no account except the synthetic one, and its password hash matches no password.

## Giving CI its own way into staging, once

The account holder does this once staging is behind Access and `bootstrap:admin --remote staging` has created the synthetic CI admin, and **before** merging the change that adds the `staging-smoke` job. Without these secrets the job fails, and so does `ci` on `main`.

1. In the Zero Trust dashboard, create an Access **service token** for CI, valid for one year at most. Put a reminder in your calendar two weeks before it expires.
2. Add a second policy to staging's Access application, beside the one for named people: action **Service Auth**, including only this service token. Never use "Bypass" or "Allow" for it.
3. Run the fix `0001_synthetic_member.sql` if it has not run yet (`deploy.md`, "Proving the audit log's triggers on staging").
4. Sign in to staging as the CI admin. Choose a new random password, register a passkey on your own device, and set up the authenticator app. Choose to enter the key by hand and copy it: it is the app secret below.
5. Confirm that the `staging-smoke` environment allows `main` only and has no admin bypass. Otherwise a workflow on any branch could read the secrets. This must print `false`, then `main` and nothing else:

```
gh api repos/5bbvm/dar-alwaqar/environments/staging-smoke --jq .can_admins_bypass
gh api repos/5bbvm/dar-alwaqar/environments/staging-smoke/deployment-branch-policies --jq '.branch_policies[].name'
```

6. Set the five secrets in that environment. Each command asks for the value and hides it:

```
gh secret set SMOKE_ACCESS_ID --env staging-smoke
gh secret set SMOKE_ACCESS_SECRET --env staging-smoke
gh secret set SMOKE_LOGIN_CODE --env staging-smoke
gh secret set SMOKE_PASSWORD --env staging-smoke
gh secret set SMOKE_TOTP_SECRET --env staging-smoke
```

The app secret is 32 capital letters and digits, without spaces. Keep the account's password and recovery codes in the password manager, and clear the clipboard history.

After the break-glass drill on this admin, or any restore that clears second factors, repeat steps 4 and 6 for the password and the app secret.

## Tokens

Every token is a custom API token with the narrowest permissions the job needs. Workers and D1 permissions cannot be narrowed below the account (D-092).

| Token             | Used by                                     | Where it is stored                       | Expiry and rotation       |
| ----------------- | ------------------------------------------- | ---------------------------------------- | ------------------------- |
| Staging deploy    | the staging deploy job, from `main` only    | GitHub Environment `staging` only        | 90 days (D-104)           |
| Production deploy | the production deploy job, after approval   | GitHub Environment `production` only     | 90 days; created in T0.8f |
| CI's Access token | the `staging-smoke` job, from `main` only   | GitHub Environment `staging-smoke` only  | one year at most (D-104)  |
| Analytics read    | the API Worker, to count errors (D-109)     | GitHub Environment, then a Worker secret | see `observability.md`    |
| Operator run      | one operator command (`bootstrap-admin.md`) | nowhere: pasted once, hidden             | revoked after the run     |

- **Permissions** (D-105): start with Workers Scripts Edit and D1 Edit, on this account only. Add one permission at a time, only when a run fails for its lack, and record it here with the failing message (names only). Never added: User Details, Memberships, R2 Storage Edit, or any zone permission. The permissions in use are recorded here after the first staging runs.
- **Scope:** Cloudflare secrets (the token and the account ID) exist only as environment secrets, never at repository or organisation level, where a workflow dispatched from any branch could read them. Only steps that run wrangler receive them (D-105). The one exception is the read-only `ANALYTICS_READ`, which goes to the step that writes the Worker secrets (D-109).
- Rotation: create the new token, update the environment secret, run a deploy, then revoke the old token.
- Creating, rotating or revoking a token is the account holder's action (CLAUDE.md, credentials).
- No production token exists on a developer machine. The one exception (D-104, answer 10): the holder's operator commands (bootstrap, break-glass, the importer, and the erasure commands of D-107) run on the holder's computer with a D1-only token created for that run and revoked straight after, each run logged in the operations log.
- Interactive Wrangler logins are for creating resources only, never for production data operations. Afterwards the holder runs `wrangler logout`: the interactive OAuth login carries very broad scopes, including billing write.

## Production data operations

- Migrations, deletes and data fixes on production run only through `data.yml` (D-105; runbook: `deploy.md`). It runs as a manually started (`workflow_dispatch`) job in the `production` GitHub Environment: the operator types `production` as an input, and the environment approval still applies. So remote migrations still run only from CI (D-072). The job runs only a committed, reviewed SQL or script file; its inputs carry only the confirmation and the file path, never data, because run logs of a public repository can show inputs (D-043).
- Before every production migration, the script records a D1 Time Travel bookmark (`wrangler d1 time-travel info`). The bookmark is kept with the deploy record.
- Restore drills run on staging only (D-028).

## Dashboard checklist (the account holder)

Do once, then check again at each security gate:

1. **Login:** two-factor authentication on the Cloudflare login, preferably a security key. Store the recovery codes offline.
2. **Members:** the account has no member other than the holder.
3. **Billing and usage:**
   - Workers Paid is active.
   - Set the spending limit and the low-threshold billing alerts (D-033).
   - Turn on usage notifications for Workers, D1 and R2.
4. **Staging behind Access (D-042):**
   - Create a Zero Trust organisation on the free plan.
   - On `dar-alwaqar-api-staging`, enable Cloudflare Access for `workers.dev`, and confirm that preview URLs are off.
   - The policy allows only named people.
5. **Production exposure:** after the first production deploy, confirm that `workers.dev` and preview URLs are off for `dar-alwaqar-api-production`. The Wrangler configuration also sets them off.
6. **Tokens:** create the tokens T0.8 defines, with expiry dates. Put each one only in its GitHub Environment, and add a calendar reminder for rotation.
7. **Audit log:** review the account's audit log for unexpected token or member changes at each security gate.
