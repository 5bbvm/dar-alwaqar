# Technical brief for counsel: Dar Al-Waqar (D-019)

Date: 2026-11-30 · Status: **draft for the maintainer's review** · Not legal advice.

## 1. Purpose

Dar Al-Waqar is a management system for one Quran memorization center in Jordan. It will store personal data about children and their guardians. Before any personal data is stored, we need counsel's guidance under the Jordanian Personal Data Protection Law (Law No. 24 of 2023) on these points:

- the privacy notice;
- guardian consent;
- which personal data may be collected;
- how long each copy is kept and how it is deleted;
- whether and how data may be processed outside Jordan.

This brief describes the system as designed, so that counsel can advise on it. Where we cite the law, it is **our own reading**, taken from the unofficial English translation and the SANAD guide. It is listed for counsel to confirm or correct. We know the Arabic text in the Official Gazette governs.

The decisions that follow from counsel's advice will be recorded in the project's decision log. No personal data will be stored until then.

## 2. The system in brief

- **Users:** about 100 people in total: the center's administration, its teachers, the enrolled students (currently boys, most or all of them minors; to be confirmed by the center) and their parents or guardians. There is no self-signup. The center creates every account and hands each person a login code and a temporary password.
- **What it does:**
  - teachers record daily attendance and a short evaluation for each student (grades and an optional note) and set the next memorization assignment;
  - parents see their children's records and receive notifications;
  - students see their own assignment and results;
  - admins manage sections and people, schedule exams, publish results and issue certificates.
- **How it is delivered:** a web app that users can install on their phones' home screens. There are no native apps, no advertising, no analytics trackers and no data sales.
- **Where it runs:** entirely on Cloudflare's developer platform. Cloudflare, Inc. is a US company with a global network that includes a point of presence in Amman. Details are in §4.

### Roles (our understanding, for counsel to confirm)

- **The center** decides why and how the data is processed. We take it to be the **controller**.
- **The maintainer** builds and operates the system and has technical access to all production data. They act for the center, so a written agreement between the maintainer and the center is likely needed (Q11).
- **Cloudflare and Sentry** process data on the center's behalf. We take them to be **processors**, under their standard data processing agreements (Q3).

## 3. Personal data the system would hold (proposed, for the gate to confirm)

The principle is to collect as little as possible about minors. Every item below is a **proposal**, and counsel and the center decide.

| Who                      | Data                                                                                                                                                                                                    | Purpose                                                     | Who can see it                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------- |
| Everyone with an account | Full name, center-issued login code, role(s), gender, account status                                                                                                                                    | Identify users and control access                           | Admins; teachers see their own students            |
| Everyone with an account | Password (stored only as a one-way Argon2id hash)                                                                                                                                                       | Sign-in                                                     | No one, including the center                       |
| Everyone with an account | Sessions: a hashed token, created and last-used times, and a coarse device description. Sessions end after 30 days of inactivity (at most 90 days); for admins, 12 hours of inactivity (at most 7 days) | Keep users signed in; let them sign out other devices       | The user; admins for security                      |
| Admins only              | Second-factor data: passkey public keys, an encrypted authenticator-app secret, hashed single-use recovery codes                                                                                        | Mandatory two-factor sign-in for admins                     | No one                                             |
| Students (minors)        | Section enrollment history                                                                                                                                                                              | Organize classes and attribute records to the right section | Admins, the section's teachers                     |
| Students                 | Attendance per session (present, late, absent, excused)                                                                                                                                                 | Core function; inform parents                               | Admins, their teachers, their parents, the student |
| Students                 | Daily evaluation: grades for memorization, tajweed and behavior, plus an **optional free-text teacher note**                                                                                            | Core function; inform parents                               | As above                                           |
| Students                 | Next assignment (short free text)                                                                                                                                                                       | Core function                                               | As above                                           |
| Students                 | Exam nominations, results and certificates (name, level, date, result)                                                                                                                                  | Core function                                               | As above                                           |
| Parents/guardians        | Full name, links to their children                                                                                                                                                                      | Show each parent only their own children                    | Admins                                             |
| All users                | In-app notifications; a push subscription per device (only a technical address issued by the phone's push service)                                                                                      | Deliver notifications                                       | The user                                           |
| All users                | An audit trail of sensitive actions (who, what, when, and on which record)                                                                                                                              | Security and accountability                                 | Admins                                             |
| All users                | Short-lived technical logs: request metadata, including IP address; never passwords or request bodies                                                                                                   | Security and troubleshooting                                | The maintainer                                     |

**Not proposed:**

- national ID numbers (if one is ever required, it is never used to log in, per D-007);
- dates of birth;
- photos;
- home addresses;
- parents' or teachers' phone numbers;
- health information.

The center's contact phone and group link are center settings. Our reading is that they are not personal data, unless the phone number is an individual's own mobile. Counsel to confirm.

**A specific concern: the free-text teacher note.** Free text can capture sensitive information about a child (health, family, behavior) even when nobody intends it. We propose a short length limit, clear guidance to teachers in the interface, and encryption of the note at the application level. Counsel's view is requested (Q6).

## 4. Data flows and services

1. A user's phone connects over HTTPS to Cloudflare's nearest point of presence, normally **Amman**. TLS (encryption in transit) ends there, which means Cloudflare's network handles the data unencrypted at that point.
2. The request is passed to the application code (a Cloudflare Worker). By design (D-026), the code runs in a Cloudflare data center **next to the database**, which is outside Jordan, most likely in Europe. Below the Enterprise tier, Cloudflare does not let us restrict where processing happens.
3. The database (Cloudflare D1) and file storage (Cloudflare R2, for certificates and backups) are stored in the region chosen in §6.
4. Notifications to phones go through the phone maker's push service: Apple for iPhones; Google or Mozilla for Android browsers. The push itself carries nothing. The app on the phone then shows a fixed, generic text ("New update from the center"), without a child's name or grades. The details are visible only inside the app after sign-in.
5. Error reports go to Sentry (a US company with an EU data region), with personal data scrubbed before sending.
6. **Backups:**
   - Cloudflare keeps point-in-time history of the database for 30 days (Time Travel).
   - A nightly encrypted export is stored in a locked storage bucket on Cloudflare.
   - Once a week, an admin downloads the latest encrypted export to storage outside Cloudflare. Where that copy is kept is to be decided with the center (Q9).
   - Only two people hold the decryption key: the maintainer, and the center director, who keeps a sealed offline copy.
7. The source code is hosted publicly on GitHub. **No personal data is ever stored there**; this is a standing project rule. The automated checks run only on code and synthetic test data. The test (staging) environment holds only synthetic data and is restricted to named people.

| Service                                                                                             | Role                             | Personal data it sees                            | Location                                                  | Outside Jordan? |
| --------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------ | --------------------------------------------------------- | --------------- |
| Cloudflare (network, Workers, D1, R2, Queues, Browser Rendering for certificate PDFs, Workers Logs) | Hosting and processing           | All of it                                        | Edge in Amman; processing and storage outside Jordan (§6) | **Yes**         |
| Sentry                                                                                              | Error monitoring                 | Scrubbed technical errors; possibly IP addresses | US or EU (selectable)                                     | **Yes**         |
| Apple, Google and Mozilla push services                                                             | Deliver notifications            | Device push address and the time; no content     | Global                                                    | **Yes**         |
| GitHub                                                                                              | Source code and automated checks | None                                             | US                                                        | Not applicable  |
| The off-Cloudflare backup location                                                                  | Disaster recovery                | Encrypted full export                            | To be decided (Q9)                                        | Depends         |

**Contracts:** whether Cloudflare's and Sentry's standard data processing agreements meet the law's requirements is a question for counsel (Q3).

## 5. Transfers outside Jordan (our reading, to confirm)

- **Article 15** appears to prohibit transferring personal data to a recipient whose protection is below the law's level, unless an exception applies. One exception is consent given after the data subject is told about the insufficient protection.
- The **Security Instructions (Art. 6)**, per the SANAD guide, appear to require an impact assessment for transferring databases abroad.
- We did not find a list of approved countries.
- **Every option on this platform involves a transfer abroad.** Regional cloud regions in the Gulf would also be abroad. Hosting inside Jordan would mean abandoning the current platform, at a higher cost that we have not yet established.

## 6. Question for the gate: should data be stored in the EU?

Cloudflare lets us fix the storage region of the database and file storage to the EU (the `eu` "jurisdiction"). **The choice is permanent** once the resources are created (project ticket T0.4), so it must be made before then.

|                              | `eu` jurisdiction                                                                                                                                                                                                                                                        | No jurisdiction (location hint only)                                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where data is stored at rest | Within the EU for the database, its replicas and file storage, per Cloudflare's documentation (developers.cloudflare.com, D1 "data location" and R2 jurisdictions). Where Time Travel history is stored under `eu` is not documented in what we read                     | Cloudflare places the database near a hinted region (for example eastern Europe), with no jurisdictional guarantee. Where replicas and history are stored is not documented in what we read |
| Legal argument under Art. 15 | Possibly stronger: the EU (GDPR) is a well-known high-protection regime. Counsel to advise                                                                                                                                                                               | Weaker: no fixed jurisdiction to point to                                                                                                                                                   |
| Performance                  | The exact EU region is Cloudflare's choice. Our location hint is ignored. We expect this to be mitigated by running the code next to the database; it will be measured in T0.4                                                                                           | We can hint the region closest to Jordan. The likely latency gain is small                                                                                                                  |
| Cost                         | Same price as far as we found (not confirmed for the EU option)                                                                                                                                                                                                          | —                                                                                                                                                                                           |
| What it does **not** change  | Processing at the network edge (normally Amman) and where the code runs; job queues (we propose they carry record IDs only); Workers Logs; certificate rendering (Browser Rendering sees the student's name); Cloudflare's status as a US company; push services; Sentry | Same                                                                                                                                                                                        |

Our technical recommendation is the `eu` jurisdiction. We found no price difference, the performance effect is expected to be small (to be measured), and it gives a clear, documented storage location. The legal weight of that choice is for counsel.

## 7. Retention: every copy the procedure must cover

Decision D-020 provides that the retention periods set by the gate override the project's earlier "never delete" rule. Records past their period are anonymized or deleted by a defined procedure. We need a period for each data category in §3, and the procedure must reach every copy:

| Copy                                         | Technical constraint                                                                                                                               |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| The live database                            | Can delete or anonymize at any time                                                                                                                |
| Database history (Time Travel)               | Kept 30 days by Cloudflare. We have not confirmed whether it can be shortened. A deleted record therefore persists in history for up to 30 days    |
| Nightly encrypted exports in a locked bucket | A locked object cannot be deleted before its lock expires. So the lock period and the number of kept exports must fit within the retention periods |
| The weekly off-Cloudflare copy               | Must be rotated and destroyed on the same schedule                                                                                                 |
| Technical logs (Workers Logs)                | Short retention, measured in days (the exact figure under Cloudflare's new pricing from 2026-12-01 is to be confirmed)                             |
| Sentry                                       | 30 days on the plan we use                                                                                                                         |
| Certificates (PDFs)                          | Kept as long as the related exam record                                                                                                            |
| Push services                                | Transient                                                                                                                                          |

Questions for counsel:

- How long should records about a child be kept after the child leaves the center?
- Must certificates and exam results outlive the rest of the record, as proof of achievement?

## 8. What the system can do for compliance

- **Privacy notice:** shown at first sign-in and from a fixed place in the app. The version each user saw is recorded.
- **Note on what this brief covers:** counsel's written advice and the location of the off-Cloudflare backup are **not** stored in the project's public repository. Only the resulting decisions are.
- **Guardian consent:** the admin records, for each student, which guardian consented, when, and to which version of the notice. Alternatively, the guardian confirms in the app at first sign-in. Counsel to choose (Q4).
- **Access and portability:** an admin can export one child's full record on request.
- **Correction:** records can be corrected, and every correction is audited.
- **Deletion or anonymization:** by the procedure in §7.
- **Breach response:**
  - The audit trail and logs can identify whose data was affected.
  - Our reading of **Art. 20** is that affected people must be notified within **24 hours** and the regulator's Unit within **72 hours**. We will build the incident runbook around the deadlines counsel confirms.
- **Security:**
  - Encryption in transit everywhere, and encryption at rest by the platform.
  - Application-level encryption of designated sensitive fields.
  - Role- and ownership-based access, so a parent sees only their own children.
  - Mandatory two-factor sign-in for admins, with a recovery path that does not weaken it.
  - Re-entry of the password before sensitive actions such as exports.
  - Lockout against password guessing.
  - Security testing against the OWASP Web Security Testing Guide before the pilot and before launch.

## 9. Questions for counsel

1. Is our reading of the transfer rules (Art. 15 and the Security Instructions) correct? Which route is required for our case: guardian consent with disclosure, an impact assessment, contracts, or something else?
2. Should data be stored in the EU (§6)? Does the choice of region change the answer to Q1?
3. Do Cloudflare's and Sentry's standard data processing agreements suffice, or are additional terms needed?
4. **Consent:**
   - Who gives consent for a minor?
   - What must the notice contain?
   - Is a record made by an admin enough, or must the guardian confirm personally, in writing or in the app?
   - Does a student's own account (with view-only access to their own data) need anything further?
5. Is a Data Protection Officer required for this center (our reading of Art. 11(A): minors' data and transfers abroad)? Is registration with the regulator, or a processing register, required?
6. Is the free-text teacher note acceptable with the safeguards in §3, or should it be removed or restricted further?
7. What retention period applies to each category in §3, and to certificates specifically (§7)? Is a 30-day residual copy in database history acceptable after deletion?
8. Please confirm the breach-notification deadlines and recipients (Art. 20).
9. Where may the weekly off-Cloudflare backup copy be kept? On center-owned storage in Jordan, for example?
10. Is there anything in the proposed data inventory (§3) that should be added (for example a guardian contact number) or removed?
11. What must the agreement between the center (controller) and the maintainer, who operates the system and can access all data, contain? Do the roles in §2 match the law's definitions?
12. Students who are not minors (if any): does anything differ for them?
