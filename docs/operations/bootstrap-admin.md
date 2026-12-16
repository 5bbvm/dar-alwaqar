# Creating the first admin (D-104 answer 10, D-106)

A new environment has no admin and no screen to create one. The account holder creates the first with this command. It does nothing once any admin exists. This document contains no personal data and none may be added (D-043).

## Who may run it, and where

Only the Cloudflare account holder, in a terminal on their own trusted computer. Never in CI, and never in an agent's terminal: the command takes a real name and shows a temporary password.

**Until the data-protection gate closes, use a synthetic name** (D-067, D-104 answer 2).

**On staging, only once it is behind Access** (`cloudflare-account.md`, "Putting staging behind Access, once").

## The token for one run

`--remote` needs a Cloudflare API token made for this run:

1. In the dashboard, create a custom token with **D1 Edit** only, on this account only, with the shortest expiry offered.
2. Run the command and paste the account ID and the token when asked. Nothing is shown as you paste.
3. **Revoke the token as soon as the command ends,** then clear the clipboard history.

Never put the token in a file, in an environment variable or on the command line.

## Running it

```
pnpm --filter @dar-alwaqar/api bootstrap:admin --remote <staging|production>
```

Without `--remote` it works on the local database and needs no token.

1. If it answers "Unset NAME first", that setting could weaken or reroute the connection. Clear it for this window only, then run the command again: `Remove-Item Env:NAME` in PowerShell.
2. Paste the account ID, then the token.
3. Type the environment's name to confirm.
4. The command checks the database before it changes anything: the API handles text as expected, this computer's clock agrees within a minute, and the database has exactly this checkout's migrations.
5. Type the admin's name and gender.
6. It shows the new login code and person ID **before** it creates anything. Write both down now.
7. Wait for the result. If the connection drops, the command checks three times over about 15 seconds, so it can take up to about two minutes. Do not press Ctrl+C (pressing it twice stops the command without a result), and do not close the window.
8. It shows a temporary password once. Hand it over in person with the login code.
9. Copy the last line into the operations log. It names no one.
10. Close the terminal window, which still holds the password.

The admin then signs in, chooses a new password, and enrols a passkey and an authenticator app.

## If the result could not be confirmed, or the command stopped without one

The connection may have dropped after the database accepted the change. No password is shown. If the message says that the database refused the request with code 10000 or status 403, check the token's permission first.

Keep the **login code and person ID from every such run**. Create a new token (you revoked the last one), then run the command again:

- **It creates an admin:** use the new credentials. The earlier run may have left a person with no admin role, under the ID you kept. Record that ID in the operations log, so the row can be erased (T0.8d).
- **It says an admin already exists:** the earlier run got through. Use break-glass (`mfa-break-glass.md`) with the login code you kept; if there were several uncertain runs, try each code. If the earlier run was cut part-way, the admin's `account.created` entry may be missing: note that in the operations log beside the break-glass line.
