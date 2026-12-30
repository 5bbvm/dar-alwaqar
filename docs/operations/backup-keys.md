# Backup key procedure (D-028, D-041)

This document describes **how** the backup encryption key is handled. It contains **no key material**, no names and no locations, and none may ever be added (D-043).

## What the key protects

- The nightly export (D-028) is encrypted with [age](https://age-encryption.org) to a **public key** (recipient).
  - The public key is not secret. It is `BACKUP_RECIPIENT` in `apps/api/wrangler.jobs.jsonc`, committed in this public repository (D-108). Whoever has it can make a file, but can read none.
  - Staging has its own, separate key pair, and that key never decrypts production data.
- Only the matching **private key** can decrypt an export. Whoever holds it can read every backup, so it is never stored on Cloudflare, on GitHub or in this repository.

## Holders

| Copy      | Holder              | Form                                                                                                                                        |
| --------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary   | The maintainer      | An entry in their password manager                                                                                                          |
| Secondary | The center director | A sealed offline copy: a paper printout, or an encrypted USB drive whose passphrase is kept separately. It is in a tamper-evident envelope. |

No one else holds a copy. Holders are identified by role only in this document.

## Generating a key pair (once per environment, and at rotation)

1. On the maintainer's own trusted computer, generate the pair with `age-keygen` (version 1.3 or later). Keep its default kind, a post-quantum key, whose public key starts with `age1pq1` and is about 2,000 characters long. Do this outside the repository folder.
2. Store the private key in the password manager immediately. Name the entry by environment and the date it was generated, and note the key's **fingerprint** in it, which every backup of format 2 names (D-130): `printf %s '<public key>' | sha256sum | cut -c1-16` (Git Bash). **For a key that exists already,** run it once on the `BACKUP_RECIPIENT` of that environment in `apps/api/wrangler.jobs.jsonc`, and add the result to the key's entry.
3. Prepare the secondary copy, seal it, and hand it to the center director in person. Record the handover date in the password-manager entry, without the key.
4. Set the public key as `BACKUP_RECIPIENT` for that environment in `apps/api/wrangler.jobs.jsonc`, merge and deploy. While it says `unset`, no backup is made, and a production deploy is refused.
5. Securely delete any file containing the private key from disk.
6. Run the verification below before relying on the new key.

## Verification (after generation, then every 6 months)

1. Download the newest backup of **staging**, and confirm it opens with the staging private key: `pnpm --filter @dar-alwaqar/api audit:digest --file <backup> --sha256 <recorded SHA-256>`, with the `sha256` metadata from the dashboard (in format 2, that of `manifest.json`). It asks for the key with hidden input, from the password manager, decrypts in memory and shows no row. It must print the environment and the time. A backup that is not the recorded one is refused, and so is another key.
2. For production, check that the public key configured in the Worker matches the primary copy. `age-keygen -y` derives the public key from the private key.
3. Once a year, the director unseals the secondary copy in the maintainer's presence. Confirm it derives the same public key, then reseal it in a new envelope.
4. Record each verification date (no key material) in the operations log.

## Weekly off-platform download

1. An admin opens «الإعدادات» → «النسخ الاحتياطية» and downloads the newest backup, re-entering their password when asked (D-040). The download is audited, and every admin gets a notice.
   - The file's name must end in `.tar`. If it is saved as `manifest.json`, the app was still open from before an update: reload the page and download again.
   - If the page warns that no backup was made for a day and a half, tell the maintainer at once.
2. The file stays encrypted. It is kept only in the off-platform location agreed with the center, which is not recorded here.
   - Write its SHA-256 in the operations log, with the date. For an `.age` file: `certutil -hashfile <file> SHA256` (Windows) or `sha256sum <file>`. For a `.tar` archive it is the hash of the `manifest.json` inside, never the archive's own: `tar -xOf <file> manifest.json | sha256sum` (Git Bash). It must equal the `sha256` metadata of that file in the backups bucket. A restore from this copy needs it (`restore.md`).
3. Older copies are destroyed on the schedule set by the retention procedure (D-020).

## Restoring from an export

Follow `restore.md`. In short, for the key:

1. Work on a trusted computer, never on a shared one.
2. Run `backup:import` with the encrypted backup and its recorded SHA-256. It asks for the private key with hidden input, from the password manager, and decrypts in memory (D-110). **Never decrypt a backup to a file to import it.**
3. Close the terminal afterwards. Drills always target staging (D-028).

## Rotation

Rotate the key when a holder changes, when either copy may have been exposed, or when the secondary seal is found broken.

1. Generate a new key pair (see above) and switch the Worker to the new public key.
2. **Keep the old private key** until every export, the weekly copies included, encrypted with it has been destroyed under the retention procedure. Then destroy both copies of the old key.
3. Record the rotation date and reason in the operations log.

## Loss of a copy

- **One copy is lost:** the other still decrypts. Rotate at once, and re-establish two copies.
- **Both copies are lost:** existing exports can no longer be decrypted. Time Travel (30 days) is still available. Rotate at once, then verify that the next nightly export decrypts.
