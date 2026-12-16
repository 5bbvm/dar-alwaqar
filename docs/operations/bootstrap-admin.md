# Creating the first admin (D-104 answer 10, D-106)

A new environment has no admin and no screen to create one. The account holder creates the first with this command. It does nothing once any admin exists. This document contains no personal data and none may be added (D-043).

## Who may run it, and where

Only the Cloudflare account holder, in a terminal on their own trusted computer. Never in CI, and never in an agent's terminal: the command takes a real name and shows a temporary password.

**Until the data-protection gate closes, use a synthetic name** (D-067, D-104 answer 2).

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

1. Paste the account ID, then the token.
2. Type the environment's name to confirm.
3. The command checks the database before it changes anything: the API handles text as expected, this computer's clock agrees within a minute, and the database has exactly this checkout's migrations.
4. Type the admin's name and gender.
5. It shows the login code and a temporary password once. Hand them over in person.
6. Copy the last line into the operations log. It names no one.

The admin then signs in, chooses a new password, and enrols a passkey and an authenticator app.

## If it says the result could not be confirmed

The connection may have dropped after the database accepted the change. No password is shown. Keep the **login code and person ID from every such run**, then run the command again:

- **It creates an admin:** use the new credentials. The earlier run may have left a person with no admin role, under the ID you kept. Record that ID in the operations log, so the row can be erased (T0.8d).
- **It says an admin already exists:** the earlier run got through. Use break-glass (`mfa-break-glass.md`) with the login code you kept; if there were several uncertain runs, try each code.
