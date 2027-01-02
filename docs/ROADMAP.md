# Roadmap

**The order to the first real use is set by D-116:** Phase 1, Phase 2 and Phase 3 without the student's screens, then the security gate, the restore drills, production on synthetic data, one section, and everyone. Phases 4 and 5 follow as updates.

Phases are delivered in order and tickets one at a time. Each ticket states its **goal** and its **acceptance criteria**; the design is proposed in the ticket's plan or, for Phases 1 to 3, in the approval package (D-116, CLAUDE.md). The Definition of Done applies to every ticket.

Status: ☐ todo · ◐ in progress · ☑ done

## Gate: before any real personal data (D-067)

☐ **Data protection decision.** See PRD §Data-protection gate. The outcome is recorded in DECISIONS.md. Since D-067 this gate no longer blocks Phase 0 work: it blocks loading any real personal data (the pilot, production use, any import of real records). Until it closes, every environment holds synthetic data only.

---

## Phase 0: Foundations

**Outcome:** a secure, deployable skeleton in which users can log in and reach the empty shell for their role, in production.

### ☑ T0.0 Stack and platform review (no code)

- **Goal:** review every stack and platform decision against the criteria in ARCHITECTURE.md, using current pricing, limits and library status. Report:
  - agreement, or proposed changes, each with its evidence and trade-offs;
  - the estimated monthly cost of the full setup;
  - any risks we have missed.
- **Acceptance:**
  - Each decision is either confirmed or replaced through a new entry in DECISIONS.md.
  - Nothing is scaffolded before this ticket is approved.

### ☑ T0.1 Workspace and tooling

- **Goal:** set up the monorepo, strict TypeScript, linting and formatting, tests, supply-chain settings (D-024), a pre-commit secret check (D-036), a git-ignored `security-reports/` folder (D-037), and a single check command.
- **Acceptance:** a clean clone installs and passes the check. Any lint, type or test failure fails the check.

### ☑ T0.2 Continuous integration

- **Goal:** CI runs the check on every push and pull request, plus vulnerability scanning and automated dependency updates.
- **Acceptance:**
  - A failing change is visibly blocked.
  - Secret scanning and push protection were enabled before the first push (D-036).
  - No workflow that holds secrets runs on pull requests from forks.
  - CI stays within the free tier of GitHub Actions.
- **Stated deviation (D-053):** the fork criterion is verified by the repository settings, actionlint and zizmor, not by a live pull request from a fork, because no second account is available.

### ☑ T0.3 API foundation

- **Goal:** set up the API skeleton with validated configuration, structured logging, a consistent error model, security headers, a health endpoint and contract generation.
- **Acceptance:**
  - The API refuses to start with invalid configuration.
  - Errors never expose internals.
  - The contract and the client are generated, not hand-written.
- **Verification note (D-058):** refusal at startup is proven locally in workerd. Rejection of a deploy with invalid configuration is verified in T0.8, when deploys exist.
- **Follow-ups:**
  - **T0.4:** decide whether health checks D1. Decided: it does not; health stays a liveness probe.
  - **T0.5a:** raise `cpu_ms` for password hashing (D-077), set the hashing endpoints' latency target, and re-baseline the API bundle cap (D-078).
  - **T0.6:** enforce the routes' `access` declarations.
  - **T0.7 or T0.8:** choose the real-user monitoring source (D-064).
  - **T0.8:**
    - verify that a deploy with invalid configuration is rejected;
    - supply secrets before the first deploy;
    - have the deploy job check required secrets;
    - add HSTS `preload` once the domain exists.
  - **Sentry ticket:** enable `nodejs_als` (D-060).

### ☑ T0.4 Database foundation

- **Goal:** set up D1 for local development, staging and production, the migration workflow, and integration tests that run in the real Workers runtime against D1.
- **Acceptance:**
  - Migrations are repeatable and applied the same way in every environment.
  - Integration tests run isolated and deterministic.
- **Delivered (D-072):** wrangler D1 migrations with a lock, the `sql` statement layer, the typed `Database`, startup refusal without the binding, and per-file isolated D1 in tests. FK, CHECK and append-only triggers are proven in workerd and through `wrangler d1 migrations apply`.
- **Follow-ups:**
  - **Done (D-093):** the staging and production D1 bindings with `jurisdiction: "eu"`, without the parking list, plus the one-account config rules.
  - **T0.8:** apply remote migrations only from CI, then verify the trigger migration on the remote staging database (deferred from the bindings ticket, because remote migrations run only from CI); add the check that no deployed target exists without `--env` (D-093); make sure the staging Access policy exists before the first staging deploy; measure Worker placement, Smart Placement against targeted placement (D-079).

### ☑ T0.5a Password authentication and sessions (D-079)

- **Goal:** implement login, logout, the current-user endpoint, password change (forced on first login), role switching and brute-force protection. Include a way to create the first admin. Admin login was refused until T0.5b.
- **Acceptance:** every requirement in ARCHITECTURE.md §Security item 1 except MFA is demonstrated by tests, including the failure paths.
- **Follow-ups:**
  - The breached-password list is not loaded: the maintainer must approve its source and download (D-085). This blocks T0.8.
  - T0.6: granting or revoking a role must delete or rotate that account's sessions (batch plan section 9, item 11: tokens are rotated on any privilege change). The test "reads the current roles on every request, so a role granted later shows at once" (`sessions.test.ts`) documents today's behaviour and is to be revisited then.
  - T0.8: set `workers_dev: false` and `preview_urls: false`.
  - T0.8: replace the placeholder `APP_ORIGIN` values (`*.app.invalid`) in staging and production, and add the deploy check that rejects any `.invalid` origin, as `wrangler.jsonc` promises.
  - T0.8: re-measure login CPU on a deployed Worker (D-082) and decide the remote bootstrap path for the first admin.
  - T0.8: throttle rows for unknown login codes are never removed by the failure path (it stays write-light on purpose). Decide between a scheduled cleanup and cleanup on the failure path.
  - T3: device cookies for the installed PWA.
  - Done in T0.5b: the admin-login refusal is lifted and the bundle cap re-baselined (D-078, D-099).

### ☑ T0.5b Admin MFA and recovery (D-079, after T0.6)

- **Goal:** admin MFA with recovery (D-039). The MFA design goes to the maintainer before it is built.
- **Acceptance:** the MFA and recovery requirements in ARCHITECTURE.md §Security item 1 and D-039 are demonstrated by tests, including the failure paths.
- **Done:** D-094 to D-099. The merge waits for the real-browser vectors (D-099).
- **Follow-ups:**
  - Endpoints to add or remove a factor, regenerate recovery codes and read the MFA status (each with its own entry).
  - "Sign out everywhere".
  - **T0.8 blocker:** confirm the D1 guard text on remote D1 before any deploy serves users (D-095). T0.8: confirm the remote break-glass and bootstrap paths (D-097), and re-run on staging every authentication, session and transport test the local T0.5b gate marked Not Tested.
  - The future account-disable flow ends pending steps with `revokeAllPending`.
  - The web client sends code and factor submissions one at a time: a refused duplicate clears the step cookie (D-094), which could strip the cookie a winning code request set.
  - T0.8: a runbook for retiring an MFA key (D-098), and possibly mapping a TOTP row under an unknown key to a logged, fail-closed refusal instead of a 500.
  - The notice read sorts the unseen backlog; bound it if the volume grows (D-096).

### ☑ T0.6 Authorization and audit

- **Goal:** build the authorization layer (role plus ownership) and the audit trail, both reusable by every module, with a reusable test helper for the access matrix.
- **Acceptance:**
  - A sample endpoint proves allowed, denied and foreign-resource cases.
  - Audit entries cannot be altered by the application.
- **Done:** D-086 to D-089. Erasure (`active → anonymised`, `active → deleted`) is implemented as a service; no endpoint yet.
- **Follow-ups:**
  - The admin erasure endpoint and screen, with the last-admin rule (an erasure must not remove the last admin).
  - `anonymised → deleted`: refused for now (maintainer, Batch 1 answer 3). A later ticket adds it with its own audit action.
  - An index on `audit_log (subject_id, action)` when the admin view needs it.
  - ~~**T0.8 blocker:** a way to re-apply erasures after a restore in production.~~ Built in T0.8d (D-107, `docs/operations/erasure.md`); proven only by the staging restore drill (T0.8c).
  - T0.8: the audit digest.
  - ~~The first caller of `grantRole`/`revokeRole` registers `account.role_granted` and `account.role_revoked`.~~ Done in T1.3a (D-122).
  - Done in T0.5b: the admin expectations in the access matrix.
  - Two erasures of the same person in the same millisecond and mode would record two audit entries (no data survives, no transition is bypassed; no route can trigger it; since T0.8d, two overlapping runs of the request job could in theory). Fix it with the `anonymised → deleted` ticket, inside the audit module so `people` never reads `audit_log`.
  - The `(subject_id, action)` index above also serves the failure-pattern dedup query, which scans `audit_log` today (at most once per account per day).

### ☑ T0.7 Web foundation

- **Goal:** build the RTL, mobile-first app shell: design tokens, the Arabic font, the login and password-change screens, a separate layout per role that is loaded only for that role, and the installable PWA.
- **Acceptance (amended by D-101):**
  - The budgets in ARCHITECTURE.md are met.
  - Installability is proven by automated checks; the install on real Android and iOS phones moves to staging (T0.8).
  - The login screen passes the automated accessibility audit; the manual TalkBack and VoiceOver pass moves to staging (T0.8).
- **Evidence (D-100):** `pnpm e2e` runs the end-to-end tests in Chrome against the built app and the real API. They cover the headers and the CSP, chunk recovery, the accessibility audit of every screen at four sizes, and the session, update and install flows. They also record LCP and CLS on slow 4G.

### ☑ T0.7b Admin MFA screens (D-101, after T0.5b and T0.7; blocks Phase 1)

- **Goal:** the web screens for the admin second step: verify with a passkey, a TOTP code or a recovery code; first enrolment (a passkey and the authenticator app, both required, D-098; the app's QR code drawn by the client); showing the recovery codes once; the peer reset; and the security notices. The UI design goes to the maintainer before it is built.
- **Acceptance:**
  - Every answer of the T0.5b routes has a designed state.
  - End-to-end tests complete the admin login through the real API, including real-browser WebAuthn vectors through Chromium's virtual authenticator (moved from T0.7, D-101).
  - `docs/security/webauthn-checklist.md` rows 7.1-s2 and 7.2-s2 point to this ticket.
  - **Admin code stays out of the other roles' downloads, wherever it lives** (from the T0.7 P4 review). Today the check finds admin code only under `roles/admin/` and follows only static imports. It must:
    - decide which role owns each module from the import graph, dynamic imports included;
    - or rely on an architecture rule that admin-only screens live under `roles/admin/`.
  - The headers allow exactly what these screens need (`publickey-credentials-get` and `-create` for the app's own origin, `data:` images only if the QR code needs them).
- **Done:** D-103. **Evidence:** `mfa.spec.ts` runs every flow in Chrome with virtual authenticators against the real API (first enrolment, passkey and app-code sign-in, a wrong code, a recovery code, the peer reset, a dead step), with axe at 360 and 1280 px; `csp.spec.ts` runs an admin under the served CSP; `flows.spec.ts` S9 proves a parent never loads admin code; the budget check places the QR library in the sign-in chunk. The QR code needs no `data:` image.

### ☐ T0.8 Production

- **Order (D-116):** the restore drills and the production go-live come after Phase 3, so this ticket stays open while Phases 1 to 3 run.
- **Split (D-104):** T0.8a deploy pipeline and guards → T0.8b staging bring-up and remote verification → T0.8c backups, importer and restore drills → T0.8d erasure re-apply, throttle cleanup and the MFA key runbook → T0.8e observability → T0.8f production go-live. Each is its own pull request; the acceptance below is met across them. T0.8c comes in two parts (D-108): the nightly export and the download, then the importer, the sign-in reset and the restore drills.

- **T0.8c part 2 (D-110):** the importer (`backup:import`, decrypts in memory), `data.yml` `time-travel` and `migrate` up to a chosen migration, the sign-in reset as a reviewed data fix, and `docs/operations/restore.md`. Pending on staging: the three drills, which also confirm that a data fix that fails on D1 leaves nothing behind (`data-fixes/staging/0006`).

- **T0.8e (D-109):** error counts in Analytics Engine, notices to every admin for repeated server errors and for the critical class, the audit digest chain with `audit:digest`, and the web app's error and Web Vitals reports. Pending on staging: the read token, the p75 query and a week of the chain. **Follow-up:** page the audit log's read in the digest job (and in the export, D-028) before the log reaches 30,000 rows, when the digest is written with a warning; past about 70,000 rows the jobs Worker's 300 ms CPU limit stops it, and the "no digest" notice fires every day.
- **Carried in by D-101:** browser error reporting (ARCHITECTURE §Operations); on staging, the PWA install on real Android and iOS phones (with the manifest fetched through Cloudflare Access) and the manual TalkBack and VoiceOver pass (before launch, the three flows of D-116); confirm that the security headers reach the single-page fallback responses; confirm the answer for a missing `/assets/*` file (D-101 item 9); field Web Vitals against the budgets (the T0.7 slow-4G numbers are lab evidence only).

- **Goal:** set up the staging and production environments in one Cloudflare account (D-092), with:
  - deployment through the protected GitHub environment, with rollback;
  - least-privilege API tokens;
  - production deploys gated by GitHub environment protection (D-036);
  - backups as set in D-028, including the importer and the weekly off-platform copy;
  - error monitoring, uptime checks, and the spend controls in D-033;
  - an incident and breach-notification runbook, with deadlines confirmed by counsel.
- **Acceptance:**
  - The app runs in production.
  - A restore from Time Travel and from an export has each been performed once on staging and documented.
  - The security headers pass an external scan.
  - Every D-092 mitigation is in place and verified:
    - deploy control: production through the approved `production` environment from `main` only, staging from `main` with its own token, nothing deployed from pull requests;
    - human-error guards: no deployed target without `--env`, guarded production data scripts that require typing the environment name, and a Time Travel bookmark before every production migration;
    - resource separation: separate resources and rate-limit namespaces, production `workers.dev` and preview URLs off, staging behind Access;
    - account hygiene: the dashboard checklist in `docs/operations/cloudflare-account.md` is done, and the token table there is filled in.

---

## Phase 1: Administration

**Outcome:** the center is fully set up: settings, sections, people, accounts and enrollments.

**Approved as one package with Phases 2 and 3 (D-119), in this order:** T1.0, T1.1, T1.3a (people and accounts), T1.3b (guardians), T1.3c (admins), T1.2, T1.4, then T2.0, T2.0b and T2.1, then T1.5.

### ☑ T1.0 Groundwork

- **Goal:** one string catalogue per part (D-117) and the admin's data layer (D-118).
- **Acceptance:** no screen changes; the other roles download less than before.

### ☑ T1.1 Center settings

- **Goal:** admins view and edit the center settings.
- **Acceptance:** changes are validated and audited.

### ☑ T1.2 Sections and schedules

- **Goal:** create, edit and archive sections; manage weekly schedules; assign teachers.
- **Acceptance:**
  - Invalid or overlapping schedules are rejected.
  - Archived sections stay available in reports.

### ◐ T1.3 Accounts

- **Goal:** create staff, students and parents; link parents to students; issue accounts with printable credential slips; reset passwords; disable accounts.
- **Acceptance:**
  - Temporary passwords are never retrievable after they are issued.
  - Disabling an account ends its sessions immediately.
- **Carried in (D-103, answer 4):** an index on `account_roles (role)`, in a migration, with a test that the admin-list and role lookups use it.

### ☑ T1.4 Enrollment

- **Goal:** enroll students in sections and transfer them, keeping the history.
- **Acceptance:**
  - Two active enrollments for one student are impossible.
  - Each historical record keeps the section it belonged to.

### ☑ T1.5 Admin home

- **Goal:** an overview of counts, today's sessions and missing attendance.
- **Acceptance:** loads in one request within the budgets.

---

## Phase 2: Teacher

Today's sessions, attendance with notification events, daily evaluation, next assignment, and the correction window with audit.

- **T2.0:** a backup in several parts, for two years of data. **T2.0b:** taking away again, after a restore, the access that was removed.
- **T2.1:** the calendar: closures, cancelled and extra sessions.
- **T2.2:** today and attendance. **T2.3:** corrections and missing attendance.
- **T2.3b:** the keys for notes. **T2.4:** evaluation and the next assignment.

## Phase 3: Parent and student, then the pilot release

Children switcher, history views, next assignment, contact links, notification inbox, push subscription and delivery, and installation guidance. The student's screens follow after the first real use (D-116).

- **T3.1:** the inbox. **T3.2:** push and its outbox (D-139). **T3.3:** the parent's screens.
- **T3.4:** installing, and who has notifications on. **T3.5:** the privacy notice and consent, after the gate.

**Gate before the pilot (D-116):** a full OWASP WSTG assessment on staging (ARCHITECTURE.md §Security testing), with no open high or critical findings; the ASVS L2 review; the performance pass on real devices; the launch checklist; the restore drills; three nights of production on synthetic data; and the data-protection gate (D-067). **Pilot with real users after this gate.**

## Phase 4: Exams and certificates

Exam levels, nomination, scheduling, grading and publishing, certificate generation and download.

## Phase 5: Reports and broadcasts

Reports with export, and broadcasts. Each release is security-tested as D-116 sets out.
