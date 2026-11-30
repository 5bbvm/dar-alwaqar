# Decisions

Each entry is final until a new entry supersedes it. To change a decision, add an entry; do not edit existing ones.

## D-001: A responsive PWA, not native apps

One web app serves all four roles, mobile-first and installable. No offline mode. The weakness of iOS push (it needs the app on the home screen) is accepted and handled through in-app guidance.

## D-002: A static SPA plus a separate API, not a full-stack SSR framework

The whole app sits behind login, so server-side rendering and SEO add nothing.

- A static SPA served from the edge, plus an explicit API, gives the smallest server attack surface. There are no implicit server-function endpoints, which is the class of issue behind the React Server Components remote code execution flaw (CVE-2025-55182).
- A strict CSP is easy to enforce.
- Hosting the frontend costs almost nothing.
- Navigation is instant once the app shell is cached.

## D-003: TypeScript end to end, with Hono and contract-first validation

One schema source drives validation, types and the API contract shared with the web app. Go was considered and rejected: at this scale the database is the bottleneck, and shared types matter more than raw throughput.

## D-004: PostgreSQL as the only datastore, with pg-boss for jobs (superseded by D-017)

Reliable job enqueueing in the same transaction as the change that causes it. No Redis. This keeps cost and operations minimal.

## D-005: Server-side sessions, not JWT

Opaque session tokens in secure cookies. Sessions can be revoked instantly, and no stale claims are carried in tokens.

## D-006: One origin through Caddy, with Cloudflare in front (superseded by D-017)

Caddy serves the web build and proxies the API on the same origin, so there is no CORS and no cross-site cookie handling. Cloudflare provides TLS, a firewall, DDoS protection and edge caching.

## D-007: Center-issued login codes; the national ID is not an identifier

Accounts are created by the center. If a national ID is collected at all (see the data-protection gate in the PRD), it is never used to log in.

## D-008: Version 1 tracks evaluations, not memorization positions

Teachers record attendance, grades, a note and a free-text next assignment. Surah/ayah tracking and progress maps are a future module, built on the modular architecture without changes to version 1 modules.

## D-009: Typst for certificate PDFs (superseded by D-017)

Typst renders Arabic and RTL text correctly, is fast and light on memory, and avoids the cost and slowness of a headless browser.

## D-010: Cloudflare R2 for files

S3-compatible, with no egress fees and a free tier that covers this scale. Files are private and accessed only through short-lived links.

## D-011: Teachers examine; there is no separate examiner role

Examining is a teacher permission. A setting may forbid teachers from examining their own section's students (still an open question in the PRD).

## D-012: A single center with sections only

No multi-tenancy. Gender is modeled on users and sections but not enforced in version 1.

## D-013: Western digits in the UI

All numbers use 0–9, including in an otherwise Arabic interface.

## D-014: Attendance is recorded by exception

Every student counts as present unless the teacher marks them absent, late or excused, and the boxes start empty. Most students attend, so this keeps the teacher's daily task to a few taps.

## D-017: Run entirely on Cloudflare's developer platform

**Supersedes:** D-004 (PostgreSQL and pg-boss), D-006 (Caddy on a droplet) and D-009 (Typst).

**Choice:** Workers (API and static assets on one origin), D1, Queues, Cron Triggers, R2 and Browser Rendering.

**Why:** measured against the non-negotiables:

- **Security:** no server, operating system, SSH or container surface to harden; DDoS protection and WAF are built in.
- **Cost:** about $5/month instead of about $15.
- **Operations:** a single maintainer, so fewer moving parts matter.
- **Performance:** the edge network is close to users, with automatic scaling.

**Trade-offs accepted:**

- D1 is SQLite-based and has no interactive transactions. We use atomic batches plus constraints, with persistence isolated so a later move to Postgres via Hyperdrive stays contained.
- Platform lock-in. Hono and the application code stay portable.
- Password hashing runs as WebAssembly, so logins are slightly slower.
- Each database round trip costs latency, so screens batch their queries.

To be verified with current pricing and limits in T0.0.

## D-016: Decisions stay open to evidence-based challenge

Claude Code is expected to challenge any decision (stack, platform, architecture) when it has evidence of a better option against the non-negotiables. Changes are proposed, agreed and recorded here, never applied silently. T0.0 is the first formal review.

## D-015: OWASP WSTG as the security verification standard

Full WSTG assessments run at defined milestones (before the pilot and before launch), under the rules in ARCHITECTURE.md §Security testing. Testing every ticket against the full guide would cost too much for too little; at milestones it is required.

## D-018: Order of work around the data-protection gate

T0.1–T0.3 (tooling, CI and the API skeleton, with no personal data) may proceed in parallel with the data-protection gate. T0.4 onward waits for the gate, because it creates the D1 and R2 resources whose jurisdiction cannot be changed afterwards.

## D-019: A technical brief for counsel

A technical brief is prepared for counsel as input to the data-protection gate. It covers the data flows, the services involved, transfers abroad and retention.

## D-020: Retention set by the gate overrides "never hard-delete"

The retention periods set by the data-protection gate take precedence over DOMAIN.md's "never hard-deleted" rule. Records past retention are anonymized or deleted by a defined procedure that covers every copy (database, backups, logs, third-party services, files). DOMAIN.md is updated after the gate.

## D-021: Backup recovery targets

- **Recovery point (RPO):** within minutes, through D1 Time Travel (30 days).
- **Recovery time (RTO):** 4 hours or less.
  Longer-retention exports complement Time Travel; their mechanism is set in T0.0/T0.8.

## D-022: Base UI as the shadcn/ui primitive library

shadcn/ui is used with Base UI primitives (`@base-ui/react`), its default for new projects. It is actively maintained and the RTL-aware styles target it.

## D-023: Where performance is measured

The API p95 budgets are measured at the server (Worker wall time per request). Field Core Web Vitals measure the end-to-end experience.

## D-024: Minimum release age for dependencies

pnpm `minimumReleaseAge` is 7 days. Urgent security patches may be installed earlier through a documented, per-package exception that is recorded in the commit.

## D-025: Rate limiting is primarily per account

Users share IP addresses on Jordanian mobile networks (carrier NAT), so IP-only limits would lock out innocent users. Login protection and lockout are keyed primarily per account. Per-IP limits exist but are generous.

## D-026: The Worker runs next to the D1 primary

D1 has no Middle East location, so a Worker running at the Amman edge would pay an Amman–Europe round trip on every database call, and an authenticated screen needs at least two. The Worker is therefore placed next to the D1 primary from day one, using a Placement Hint or Smart Placement. The region is chosen by measurement in T0.4, after the data-protection gate fixes the jurisdiction (if a jurisdiction is set, D1 ignores location hints). Static assets are still served from the edge. Placement is a performance setting, not a data-residency control.

## D-027: Transactional outbox for side effects

D1 and Queues cannot be written atomically. A change that causes a side effect writes an outbox row in the same D1 `batch`. The row is dispatched to Queues immediately (`waitUntil`), and a cron sweeper re-sends anything left undispatched. Consumers are idempotent by outbox ID.

## D-028: Backup mechanism

- A nightly Worker cron (03:00 Asia/Amman) reads every table in one read-only D1 `batch`. A batch is one SQL transaction, so the snapshot is consistent without a write freeze. D1 serializes it with writes, which delays them briefly. When the data outgrows a single batch, the fallback is a brief write freeze or chunking by a high-water mark.
- Each export is tagged with the migration version, encrypted to an age (X25519) public key whose private key is never stored on Cloudflare, and written to a dedicated R2 bucket with a bucket lock and a bucket-scoped token.
- Once a week, an admin downloads the latest encrypted export to storage outside Cloudflare. This is the only copy that survives loss or compromise of the Cloudflare account. It is covered by the retention procedure (D-020).
- The importer is part of T0.8. Restore drills run on staging only, because Time Travel restores in place.
- Recovery point: minutes inside the account (Time Travel); 24 hours from the nightly export; up to 7 days after account loss (the off-platform copy).

## D-029: Separate Cloudflare accounts for staging and production

Workers and D1 API token permissions are account-wide, so isolation requires two accounts. Each account is on Workers Paid; staging cannot run on Free, because Argon2 does not fit in 10 ms of CPU.

- The only custom domain belongs to production. Subdomain zones in another account are Enterprise-only, so staging runs on its `workers.dev` subdomain.
- **Accepted trade-off:** staging has no zone-level settings, such as the edge rate-limit rule. WSTG assessments on staging cover the application; the edge configuration is verified on production by an external scan (T0.8).

## D-030: Vitest pinned to 4.1.x

`@cloudflare/vitest-pool-workers` supports only `vitest ^4.1`. Vitest stays on 4.1.x, a documented exception to "latest stable", until the pool supports a newer major.

## D-031: Files are streamed through the Worker

Certificates and exports are streamed by the Worker after an authorization check. No presigned or bearer links are issued, so a link cannot be forwarded to someone without access. This supersedes the "short-lived links" wording in D-010; R2 itself stays.

## D-032: Node.js 26 LTS for tooling

Node.js runs only the tooling (Wrangler, Vite, tests), never production. Node 26 is the current LTS line.

## D-033: Spend controls

Both accounts have:

- a Workers spending limit, set well above expected cost, because reaching it blocks Workers;
- billing email alerts at a low threshold;
- `limits.cpu_ms` in the Wrangler configuration.
  The production zone also has its single free WAF rate-limit rule in front of `/api/auth/*`. These replace the earlier "alerts below billable thresholds" wording.

## D-034: Argon2id parameters

Passwords are hashed with Argon2id using OWASP's low-memory equivalent configuration: m = 7 MiB (7168 KiB), t = 5, p = 1. This fits the 128 MB isolate limit shared by concurrent requests. A per-isolate cap on concurrent hashes returns 503 with Retry-After above it. Lockout and rate checks run before any hashing. Memory use and login latency are measured in workerd in T0.5 before this is final.

## D-035: Long-lived sessions with sliding expiry

Sessions persist in an ordinary browser and in the installed PWA, with a sliding expiry of 30 days of inactivity. On iOS, the installed PWA has its own cookie storage, so users sign in once there as well. Revocation stays instant (D-005).

## D-036: The repository is public on GitHub

The code belongs to the maintainer, and the center agreed. Conditions:

- GitHub secret scanning and push protection are enabled before the first push.
- A pre-commit secret check runs locally.
- No workflow that holds secrets ever runs on pull requests from forks.
- Production deploys require approval through GitHub environment protection.
- Moving to a private repository with a self-hosted runner remains possible later. It is out of scope now.

## D-037: Security reports are never committed

WSTG assessments, findings, and anything else that describes an unfixed weakness live only in a git-ignored local folder. They are never committed, because the repository is public.

## D-038: The data region is a question for the gate

Whether D1 and R2 use the `eu` jurisdiction is decided by the data-protection gate. Counsel receives the trade-offs in the D-019 brief. The choice is permanent once T0.4 creates the resources.

## D-039: Admin MFA recovery without a second admin

**Amends:** the admin MFA requirement in ARCHITECTURE §Security 1.

1. **Two factors.** An admin registers at least two second factors (a passkey and a TOTP authenticator app) before MFA is active.
2. **Recovery codes.** At enrollment, 10 single-use recovery codes with 128 bits of entropy each are shown once.
   - They are stored only as HMAC-SHA-256 hashes under a server secret, and kept offline by the admin.
   - Using a code requires the password and is subject to lockout.
   - It writes an audit entry, notifies every admin in-app, revokes the admin's other sessions and forces MFA re-enrollment.
3. **Break-glass.** The production Cloudflare account holder runs a documented maintenance command after verifying the admin face to face.
   - The command forces a password change and MFA re-enrollment at the next login.
   - It is audited and notified to all admins.
   - It adds no new attack path, because that account already controls all data.
4. **Peer reset.** Where another admin exists, they may reset an admin's MFA, with the same audit, notification and re-enrollment.
5. **Rejected:** SMS, email and security questions.

## D-040: Session lifetimes and re-authentication

**Supersedes:** D-035's lifetime rules. D-035's persistence in the browser and the installed PWA stays.

- **Non-admin sessions:** expire after 30 days of inactivity (sliding), with a 90-day absolute maximum.
- **Sessions that hold the admin role:** a 12-hour idle timeout and a 7-day absolute maximum.
- **Re-authentication:** the password is re-entered before sensitive actions: password or MFA changes, exports, and backup download.
  These are the documented session-timeout decisions that OWASP ASVS 5.0 Level 2 requires.

## D-041: Backup key custody and download

- **Key custody:**
  - The maintainer holds the primary copy of the backup private key in their password manager.
  - A second offline copy (paper or an encrypted USB drive) is kept sealed by the center director.
  - No key material is ever stored in the repository or on Cloudflare.
  - The procedure is documented in `docs/operations/backup-keys.md`.
- **Download:** the weekly off-platform download (D-028) goes through an admin-only endpoint that streams the encrypted export, consistent with D-031. Re-authentication is required (D-040), and the download is audited.

## D-042: Cloudflare Access in front of staging

Staging's `workers.dev` hostname (and preview URLs) sit behind Cloudflare Access (Zero Trust free tier), so only named people can reach it. This complements D-029: staging never holds real personal data.

## D-043: No identifying personal data in the repository

The repository is public (D-036). No personal names, addresses, phone numbers, email addresses or anything else that identifies an individual is ever committed, in code, tests, fixtures, docs or commit messages. Test data is synthetic. A general description of the center (size, Jordan, the project name) is acceptable.

## D-044: The counsel brief in Arabic and English

The counsel brief (D-019) is maintained in English and in full Arabic, and any change is made to both versions together.

## D-045: TypeScript 7 (native compiler) for type-checking

TypeScript 7.0.x (the native port, npm `latest`) runs `tsc -b` for the whole workspace, with every strict flag on and `erasableSyntaxOnly`, so Node can run the scripts through type stripping alone. Its programmatic API is still under `unstable/*`. A tool that needs that API may get `typescript@6.0.x` for that tool only, decided in the ticket that adds the tool (T0.3 at the earliest).

## D-046: Git hooks and repository hygiene tooling

- **gitleaks** (pinned binary, verified against the release's SHA-256 checksums, installed outside the repository):
  - runs as a pre-commit hook over staged changes, failing closed if the binary is missing;
  - runs in `pnpm check` over the full history and the working folder;
  - `.gitleaks.toml` keeps the default rules and adds rules for Jordanian mobile numbers and email addresses (D-043).
- **simple-git-hooks** (no dependencies) installs the hooks from the root `prepare` script.
- **A project script, not commitlint,** checks commit messages: Conventional Commits, a `Refs:` footer, and no email addresses or phone numbers. This avoids commitlint's dependency tree for a few lines of logic.
- The check fails on any commit whose author or committer email is not the maintainer's GitHub noreply address.

## D-047: MIT license

The public repository is released under the MIT license.

## D-048: Coverage thresholds

`apps/api` and `packages/shared` enforce coverage of 90% for lines, functions and statements, and 85% for branches, from T0.1 onward. Web thresholds are set in T0.7.

## D-049: Commit message format

Commits use `type(scope): subject` (Conventional Commits) with a `Refs:` footer naming the ticket, for example `Refs: T0.1`. Commits outside a ticket use `Refs: DOCS` or `Refs: GATE-DP` (the data-protection gate).

## D-050: Code formatting

Biome formats with a 2-space indent, single quotes, a line width of 100 and LF line endings.

## D-051: Commit identity

Commits are authored as the maintainer's GitHub username, with the ID-based GitHub noreply address, set in the repository's local git config. No real name or personal email appears in the history (D-043).

## D-052: Commit identities in CI and on `main`

Authors stay the maintainer's noreply address (D-051) everywhere. GitHub's web-flow identity (`noreply@github.com`) is accepted only as the committer of commits reachable from `main`, which are the squash merges GitHub creates. It is never accepted as an author. In CI, a pull request's identity check covers only its own commits (`base..head`, read from the event file), never the synthetic `refs/pull/N/merge` commit, whose identity is not documented. The local check covers every ref except Dependabot's remote branches, whose commits never reach `main` because pull requests are squash-merged under the maintainer's authorship. Dependabot's identity is not pre-approved. It is decided in a later entry, once a real Dependabot pull request shows it. The maintainer's GitHub account keeps "Keep my email addresses private" and "Block command line pushes that expose my email" switched on, so web merges are authored with the noreply address.

## D-053: Continuous integration on GitHub Actions

- **Workflows:**
  - `ci.yml` runs on every push to `main` and every pull request, with these jobs:
    - `check`: `pnpm check`, plus a validation of every pushed commit message on `main`;
    - `dependency-review`: fails on any severity;
    - `workflow-lint`: actionlint and zizmor.
  - `pr-message.yml` validates the pull request title and body, which become the squash commit message. It also runs when they are edited. It is a separate workflow because a re-run with skipped jobs would report skipped required checks as passing.
- **Hardening:**
  - no `pull_request_target`, `workflow_run` or secrets;
  - `permissions: {}` at the top level and `contents: read` per job;
  - `persist-credentials: false`;
  - actions are pinned by commit SHA;
  - tools are downloaded with pinned SHA-256 checksums;
  - runners are pinned to `ubuntu-24.04`;
  - only superseded pull-request runs are cancelled.
- **Repository settings:**
  - squash merges only, with the pull request title and body as the message;
  - branches are deleted on merge; no auto-merge;
  - the default token is read-only, and Actions cannot approve pull requests;
  - workflows from external contributors' forks need approval;
  - allowed actions are limited to GitHub's own and `pnpm/action-setup`;
  - a ruleset on `main` with no bypass, not even for the maintainer: a pull request is required, all four checks must pass, history stays linear, and force pushes and deletion are blocked.
- **Scanning:**
  - secret scanning, push protection, private vulnerability reporting, Dependabot alerts and security updates are all enabled before the first push;
  - CodeQL default setup covers JavaScript/TypeScript and Actions.
- **Dependabot over Renovate:** it is native, needs no app installation, and supports pnpm 12. Updates are weekly, grouped, with a 7-day cooldown that matches D-024. Security updates ignore the cooldown, so a fix younger than 7 days fails the frozen install until it receives a `minimumReleaseAgeExclude` entry under D-024. Dependabot pull requests are merged with `Refs: DEPS` (D-055), after the release notes are removed from their body.
- **The Node.js patch version floats within 26** (`.node-version`), locally and in CI, so security patches flow through.
- **Residual risks, accepted:**
  - The merge dialog lets the merger rewrite the squash message after the checks have run. The push-to-`main` validation detects this after the merge; it does not prevent it.
  - `main` is unprotected for the few minutes between the first push and the creation of the ruleset.
- **A stated deviation from T0.2's acceptance criteria:** fork-PR safety is verified by the settings read back from GitHub, actionlint and zizmor, not by a live pull request from a fork, because no second account is available.
- **Cost:** $0. Standard runners are free for public repositories, and no paid security add-on is needed.

## D-054: The supply-chain settings are proven by an offline test

`pnpm supply-chain` (part of `pnpm check`) serves synthetic packages from a mock npm registry on 127.0.0.1. It runs the real pnpm against them in isolated throwaway projects, with their own store, cache and an empty user config, and it proves the following refusals:

| Case                                                                                 | Refused by                                                             |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| a version younger than 7 days                                                        | `minimumReleaseAge`                                                    |
| the same, when a dependency points to it by a tarball URL on the registry host       | `minimumReleaseAge` (pnpm resolves such a URL as the registry version) |
| a tarball-URL dependency of a dependency on another host                             | `blockExoticSubdeps`                                                   |
| a remote git dependency of a dependency                                              | `blockExoticSubdeps`                                                   |
| a release that lost its trusted publisher                                            | `trustPolicy: no-downgrade`                                            |
| an unreviewed install script                                                         | `strictDepBuilds`                                                      |
| a lockfile pinning a version younger than 7 days, installed with `--frozen-lockfile` | `minimumReleaseAge`                                                    |

The mock proves pnpm's decisions on registry metadata, not npm's signature verification. Each case asserts the behavior actually observed, so a pnpm upgrade that changes it fails the check. As defense in depth, `pnpm hygiene` rejects any `pnpm-lock.yaml` resolution that is not a registry integrity hash (a tarball URL, git or a directory).

## D-055: `Refs: DEPS` for dependency updates (amends D-049)

Besides a ticket ID, `DOCS` and `GATE-DP`, a commit's `Refs:` footer may name `DEPS` for dependency updates, such as Dependabot pull requests.

## D-056: Dependabot's commit identity in pull request checks (amends D-052)

Dependabot's first pull request showed its commits are authored by `49699333+dependabot[bot]@users.noreply.github.com` and committed by `noreply@github.com` (signed by GitHub). The CI identity check accepts exactly that author-and-committer pair, and only for a pull request's own commits (`base..head`). It is never accepted on `main` or in the local check. Squash merges replace the author with the merging maintainer's noreply address, so `main` keeps to D-051. Commit metadata can be forged on any branch, so this pair is trusted only as non-personal data, never as proof of origin.
