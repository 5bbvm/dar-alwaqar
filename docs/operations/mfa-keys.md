# The MFA keys (D-098, D-107)

Two keyrings protect the second factors: `MFA_TOTP_KEYS` encrypts the authenticator apps' secrets, and `MFA_RECOVERY_KEYS` protects the recovery and enrolment codes. Each is a list, `id:key,id:key`. The first key is used for everything new; the others only read what they wrote.

Only the Cloudflare account holder does this, on their own computer, never in CI or an agent's terminal. Never put a key in a file, a chat or on the command line.

## When

- **A key may have leaked.** See the last section.
- **The log shows `auth.mfa_key_unknown`.** A stored secret or code names a key that is no longer in the ring. Put that key back, from the password manager. Meanwhile an app code answers "unavailable", and a recovery code looks wrong. Nobody's attempts are charged for an app code.
- There is no fixed schedule for changing the keys.

Never run `deploy:secrets` again for an environment that is in use: it makes new rings, and every stored secret and code stops working. The one exception is `--only <name>`, which adds one new secret and touches no other (`deploy.md`).

## Adding a key

1. Open the environment's entry in the password manager. Copy its current ring into a new version of the entry, and keep the old one.
2. Make a new key. In PowerShell, this puts it in the clipboard without showing it:
   `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))" | Set-Clipboard`
3. In the password manager, write the new ring: a **new** ID (1 to 8 lowercase letters or digits, never used before), a colon, the new key, a comma, then the whole old ring. For example `t2:<new key>,t1:<old key>`.
4. Run `gh secret set MFA_TOTP_KEYS --env <env> --repo <owner/name>` (or `MFA_RECOVERY_KEYS`) and paste the ring when asked. Then clear the clipboard history.
5. Deploy the environment. A malformed ring stops the deploy, and the running version goes on.
6. Sign in as an admin with an app code.

Do staging first. The two environments never share a key.

## Retiring the old key

Rows move to the new key only like this:

- **An authenticator app's secret** moves when that admin signs in once with an **app code**. A passkey sign-in does not move it.
- **Recovery codes** never move. They are replaced when the admin enrols again, after another admin's reset or their own recovery.

Count what still needs the old key, in the dashboard's D1 console:

```sql
SELECT key_id, count(*) FROM mfa_totp GROUP BY key_id;
SELECT key_id, count(*) FROM mfa_codes
WHERE used_at IS NULL AND (expires_at IS NULL OR expires_at > unixepoch() * 1000)
GROUP BY key_id;
```

**Remove the old key from the ring only when its count is zero.** Then set the secret and deploy as above. Keep the old key in the password manager for as long as a backup that needs it exists: a restored copy brings the old rows back.

## If a key may have leaked

A key alone opens nothing: it also takes a copy of the database. Treat it as urgent if such a copy may have leaked too.

1. Add a new key, as above.
2. Have every admin reset by another admin, and enrol again. This replaces their app secret and their recovery codes. The last one is reset by a colleague who has finished.
3. Check that the counts are zero, then remove the old key.
