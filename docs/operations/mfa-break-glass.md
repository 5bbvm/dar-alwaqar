# MFA break-glass procedure (D-039.3, D-097)

Use this when an admin has lost their password, both second factors and their recovery codes, and no other admin can do a peer reset (or a peer reset is not enough because the password is lost too). It contains no personal data and none may be added (D-043).

It works on the local database, or on a deployed one with `--remote` (D-104 answer 10, D-106). **Prefer another admin's peer reset** when one is available.

## Who may run it

Only the Cloudflare account holder, from a machine with this repository, its dependencies and the database. That person already controls all of the data, so the command adds no new power (D-039). It adds no endpoint to the app. Run it in your own terminal, never in CI or an agent's terminal.

## Before running it

1. **Check the admin's identity face to face.** Never act on a phone call, a message or an email, whoever it claims to be from.
2. Have the admin's login code ready. It is the only thing you type about them; no name, phone number or other detail is needed.
3. Check out the commit that is deployed on that environment, and install its dependencies. The command expects that commit's database columns; from any other commit it may stop with an error, having changed nothing.
4. Note that the admin will need to be present afterwards to receive the temporary password in person.

## Running it

From `apps/api`:

```
pnpm --filter @dar-alwaqar/api break-glass:mfa --remote <staging|production>
```

With `--remote`, first create a token for this run, and revoke it straight afterwards (`bootstrap-admin.md`, §The token for one run). The command asks for the account ID and the token with the input hidden, then for the environment's name, and checks the database before it changes anything. Without `--remote` it works on the local database.

(add `--persist-to <folder>` only if the local database lives somewhere other than wrangler's default).

1. Type the login code (8 digits).
2. The command shows the name stored for that account. Check it is the person in front of you. If the name is shown with `\u{…}` escapes and a warning, the stored name contains hidden characters: stop and investigate before continuing.
3. Type `RESET <login code>` exactly to continue. Anything else stops with nothing changed.
4. The command prints a temporary password once. Hand it over in person; never send it.

## What it does

In this order, each step only if the previous ones took effect:

1. Writes a `mfa.break_glass` audit entry (no actor; every other admin sees it in their notices).
2. Ends every session and sign-in step of the admin.
3. Sets the temporary password and forces a change at the next sign-in.
4. Deletes their passkeys, TOTP and every code.
5. Puts their MFA into first enrolment (the alert window is kept; the delay is cleared).
6. Ends any session or sign-in step again.

Then it checks the stored result and only prints the password if everything is in place.

Locally, the statements are applied as one batch. Cloudflare does not document whether its remote API does the same, so the command never relies on it. If the command stops before printing, no password was shown: run it again. Every partial state is safe: the old password never reaches the enrolment path, and factors are removed only after the password has changed.

## If it says "Break-glass could not be confirmed"

Nothing was printed, so no one knows any temporary password that may have been set. The command has already checked three times over about 15 seconds. **Run it again,** with a new token if you revoked the last one. A new run completes whatever the previous one left. An earlier run that arrives late cannot undo it: its statements stop applying once the account has changed, and in any case ten minutes after it was built.

## Afterwards

1. The admin signs in with the login code and the temporary password, chooses a new password, and enrols a passkey and TOTP. They receive new recovery codes.
2. Check that the notices show an `mfa.break_glass` entry for each run of the command.
3. Copy the command's last line into the operations log.
4. If the lockout came from a suspected compromise, review the audit log and the notices for the period before the reset.

## Residual risk

The account holder could bypass the audit entry with direct SQL. The audit digest export planned for T0.8 is the control for that, as for the whole audit log.
