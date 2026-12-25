# Incidents and personal-data breaches (D-104 answer 17)

> **Draft.** Every deadline below is **awaiting counsel**. Counsel confirms them at the data-protection gate, and only the confirmed deadlines are written here, never counsel's advice text (D-043). Until the gate closes, every environment holds synthetic data only (D-067), so no notification duty can arise yet.

This document says **what to do** when something goes wrong. It names roles, never people. Each incident is recorded in the operations log, outside this repository: never in an issue, a pull request, a commit or a CI log, which are public (D-036).

## Roles

| Role                  | Who                                  | Does                                                                    |
| --------------------- | ------------------------------------ | ----------------------------------------------------------------------- |
| Incident lead         | The maintainer                       | Decides, keeps the timeline, and is the only one who acts on Cloudflare |
| Account holder        | The holder of the Cloudflare account | Closes the service, revokes tokens, runs the operator commands          |
| Center contact        | The center director                  | Decides what the center tells families and staff                        |
| Notification decision | The center, as the data controller   | Decides whether the authority and the people concerned are told         |

One person may hold several roles. When the lead is not reachable, the account holder may close the service (step 2) without waiting.

## What counts

- **A personal-data breach:** personal data was, or may have been, read, changed, lost or deleted by someone who should not have. A child's data counts in full.
- **A security incident:** a leaked secret, token or key, a compromised account (an admin's above all), a vulnerability being used, or something unexplained in the audit log or the security notices.
- **An outage:** the app or a backup does not work, without a breach.

When in doubt, treat it as a breach until the facts say otherwise.

## The steps

Write each step's time in the timeline as you go.

### 1. Notice and record

Sources: the admins' security notices, the error notice (T0.8e), the log lines named in `deploy.md` and `erasure.md`, the uptime alert, a report from a user, or GitHub's security alerts.

Start the timeline: when it was noticed, by whom (role), and what was seen. Keep copies of the evidence outside the repository.

### 2. Contain

Choose what stops the harm, the smallest first:

| What happened                                               | Do                                                                                                                                              |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| An admin account may be taken over                          | Another admin resets its second factor (settings page); if no admin is safe, break-glass (`mfa-break-glass.md`)                                 |
| A Cloudflare token leaked                                   | Revoke it in the dashboard at once, then make a new one (`cloudflare-account.md`)                                                               |
| A Worker secret leaked                                      | Rotate it: the MFA keys by `mfa-keys.md`; the throttle key with `gh secret set` and a deploy                                                    |
| The backup private key leaked                               | Rotate it (`backup-keys.md`, §Rotation). Older backups stay readable by whoever holds the leaked key until they are deleted                     |
| A GitHub token or account leaked                            | Revoke the token; check the repository's settings, rulesets and environments for changes                                                        |
| Data is being taken or changed now, or the cause is unknown | **Close the service** (`erasure.md`, "After a restore", step 1: `SERVICE_MODE` closed in both Wrangler files, merge, deploy). Health stays open |

Do not delete anything while containing: logs, backups and the audit log are the evidence. Workers Logs keep 7 days: export what you need early.

### 3. Assess

Answer, in the timeline:

- what data, of which kind (names, contact details, memorisation records, credentials), and of which roles (students, parents, staff);
- how many people, as a count;
- from when to when, and whether it is still possible;
- how: the cause, if known;
- the likely harm to the people concerned. Children's data raises it.

The audit log and the logs hold IDs only. Turning IDs into the people to notify happens on the account holder's computer, never in a public place.

### 4. Decide on notification

The notification decision belongs to the center. The lead gives it the assessment.

| Who is told                                        | When                 | How                           |
| -------------------------------------------------- | -------------------- | ----------------------------- |
| The data-protection authority                      | **Awaiting counsel** | **Awaiting counsel**          |
| The people concerned (parents for children)        | **Awaiting counsel** | Through the center, in Arabic |
| Cloudflare or GitHub, if their service is involved | As soon as possible  | Their security contact        |

Record the decision and its reasons, including a decision not to notify.

### 5. Recover

- Fix the cause through the normal path: a pull request, CI and a deploy. A fix touching a security control gets an independent review first.
- If data was changed or lost, restore it (the restore runbook, T0.8c part 2), then repeat the erasures (`erasure.md`, "After a restore").
- Open the service only when the cause is fixed.

### 6. Review

Within two weeks: what happened, why, what worked, and what changes. Record new decisions in `DECISIONS.md` without any detail that identifies a person or that is a security finding (D-043). The full review stays in the operations log.

## Practising

Walk through this document once a year with the center contact, on a made-up scenario, and fix what was unclear.
