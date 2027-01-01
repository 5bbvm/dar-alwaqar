# The notes' keys (D-136)

`NOTES_KEYS` encrypts what teachers write about a student: the notes of the daily evaluation and the next assignments. It is a list, `id:key,id:key`. The first key is used for everything new; the others only read what they wrote.

**Losing a key loses every text written with it, in every backup too.** Nobody can bring them back. So the key has two copies: the account holder's password manager, and a sealed copy with the center director (see below).

Only the Cloudflare account holder does this, on their own computer, never in CI or an agent's terminal. Never put a key in a file, a chat or on the command line. Staging and production never share a key.

## The first key

Once per environment, before the version that stores notes is deployed:

`pnpm --filter @dar-alwaqar/api deploy:secrets --env <env> --vault <bw|op> --repo <owner/name> --only NOTES_KEYS`

It makes the key, stores it in the password manager as an entry of its own, and sets the GitHub secret. It refuses if the environment already has one. If it says that the secret was not confirmed, keep the entry and follow `deploy.md` (One more secret for an environment in use): **never delete the entry of a key that the environment has.** It changes no other secret, and nothing is deployed.

For production, then make the sealed copy: write the ring from the password manager on paper, by hand, with the environment's name and the date. Then compare it with the password manager character by character, from the end to the beginning: a confused I and l, or O and 0, would show only on the day the paper is the last copy. Put it in an envelope, sign across the seal, give it to the center director, and note the day of the handover. Never print or photograph it. Once a year, when the backup key is unsealed (`backup-keys.md`), unseal and compare this one too, then seal it again. After every change of the keys, replace the envelope and shred the old one once no backup needs its keys.

## When to change it

- **A key may have leaked.** A key alone opens nothing: it also takes a copy of the database or a backup with its private key. Treat it as urgent if such a copy may have leaked too. The texts in that copy stay readable to whoever holds both; a new key protects only what is written or moved afterwards.
- **A text shows «النص غير متاح الآن»**, or the log names an unknown key. A stored text names a key that is not in the ring. Put that key back from the password manager and deploy.
- There is no fixed schedule.

## Adding a key

Follow "Adding a key" in `mfa-keys.md`, with `NOTES_KEYS` and IDs that begin with `n` (`n2:<new key>,n1:<old key>`). Staging first.

Unlike the MFA secrets, a text does not move to the new key when someone signs in. A job of the API Worker moves the old rows after the deploy: every five minutes, up to fifty notes and fifty assignments of each older key. A year of texts takes a day or two.

Each run that finds old rows logs `notes.resealed`:

- `moved`: how many it moved.
- `waiting`: how many an older key of the ring still seals. When everything has moved, the last line says 0, with `unreadable` at 0, and then the job is silent.
- `unreadable`: how many it could not read. They stay as they are, and the job says so on every run until they are dealt with. Fifty or more altered rows of one key can also keep the others of that key from moving: ask for a fix first. It also logs `notes.unreadable` with the key's ID: `key_unknown` means that the key is missing from the ring, so put it back; `altered` means that a row was changed from outside, which needs a closer look.

## Retiring the old key

Count what each key still seals, in the dashboard's D1 console:

```sql
SELECT note_key_id AS key_id, count(*) FROM evaluations WHERE note_key_id IS NOT NULL GROUP BY note_key_id
UNION ALL SELECT key_id, count(*) FROM assignments GROUP BY key_id;
```

Remove the old key from the ring only when it is not in the answer. Keep it in the password manager and in the envelope as long as **any** backup written before that day exists: a restored copy brings the old rows back, and they need the old key. The nightly backups are gone after 40 days, **the weekly copies outside Cloudflare only when they are deleted** (`erasure.md`). So once their own retention is over, delete those copies, and only then the key.
