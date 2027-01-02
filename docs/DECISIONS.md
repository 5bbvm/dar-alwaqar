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

## D-015: OWASP WSTG as the security verification standard (amended by D-116)

Full WSTG assessments run at defined milestones (before the pilot and before launch), under the rules in ARCHITECTURE.md §Security testing. Testing every ticket against the full guide would cost too much for too little; at milestones it is required.

## D-018: Order of work around the data-protection gate (amended by D-067)

T0.1–T0.3 (tooling, CI and the API skeleton, with no personal data) may proceed in parallel with the data-protection gate. T0.4 onward waits for the gate, because it creates the D1 and R2 resources whose jurisdiction cannot be changed afterwards.

## D-019: A technical brief for counsel

A technical brief is prepared for counsel as input to the data-protection gate. It covers the data flows, the services involved, transfers abroad and retention.

## D-020: Retention set by the gate overrides "never hard-delete" (refined by D-070)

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

## D-027: Transactional outbox for side effects (amended by D-116)

D1 and Queues cannot be written atomically. A change that causes a side effect writes an outbox row in the same D1 `batch`. The row is dispatched to Queues immediately (`waitUntil`), and a cron sweeper re-sends anything left undispatched. Consumers are idempotent by outbox ID.

## D-028: Backup mechanism

- A nightly Worker cron (03:00 Asia/Amman) reads every table in one read-only D1 `batch`. A batch is one SQL transaction, so the snapshot is consistent without a write freeze. D1 serializes it with writes, which delays them briefly. When the data outgrows a single batch, the fallback is a brief write freeze or chunking by a high-water mark.
- Each export is tagged with the migration version, encrypted to an age (X25519) public key whose private key is never stored on Cloudflare, and written to a dedicated R2 bucket with a bucket lock and a bucket-scoped token.
- Once a week, an admin downloads the latest encrypted export to storage outside Cloudflare. This is the only copy that survives loss or compromise of the Cloudflare account. It is covered by the retention procedure (D-020).
- The importer is part of T0.8. Restore drills run on staging only, because Time Travel restores in place.
- Recovery point: minutes inside the account (Time Travel); 24 hours from the nightly export; up to 7 days after account loss (the off-platform copy).

## D-029: Separate Cloudflare accounts for staging and production (superseded by D-092)

Workers and D1 API token permissions are account-wide, so isolation requires two accounts. Each account is on Workers Paid; staging cannot run on Free, because Argon2 does not fit in 10 ms of CPU.

- The only custom domain belongs to production. Subdomain zones in another account are Enterprise-only, so staging runs on its `workers.dev` subdomain.
- **Accepted trade-off:** staging has no zone-level settings, such as the edge rate-limit rule. WSTG assessments on staging cover the application; the edge configuration is verified on production by an external scan (T0.8).

## D-030: Vitest pinned to 4.1.x

`@cloudflare/vitest-pool-workers` supports only `vitest ^4.1`. Vitest stays on 4.1.x, a documented exception to "latest stable", until the pool supports a newer major.

## D-031: Files are streamed through the Worker

Certificates and exports are streamed by the Worker after an authorization check. No presigned or bearer links are issued, so a link cannot be forwarded to someone without access. This supersedes the "short-lived links" wording in D-010; R2 itself stays.

## D-032: Node.js 26 LTS for tooling

Node.js runs only the tooling (Wrangler, Vite, tests), never production. Node 26 is the current LTS line.

## D-033: Spend controls (amended by D-092)

The account has (one account since D-092):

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

## D-038: The data region is a question for the gate (amended by D-068)

Whether D1 and R2 use the `eu` jurisdiction is decided by the data-protection gate. Counsel receives the trade-offs in the D-019 brief. The choice is permanent once T0.4 creates the resources.

## D-039: Admin MFA recovery without a second admin

**Amends:** the admin MFA requirement in ARCHITECTURE §Security 1.

1. **Two factors.** An admin registers at least two second factors (a passkey and a TOTP authenticator app) before MFA is active.
2. **Recovery codes.** At enrollment, 10 single-use recovery codes with 128 bits of entropy each are shown once.
   - They are stored only as HMAC-SHA-256 hashes under a server secret, and kept offline by the admin.
   - Using a code requires the password and is subject to lockout.
   - It writes an audit entry, notifies every admin in-app, revokes the admin's other sessions and forces MFA re-enrollment.
3. **Break-glass.** The Cloudflare account holder runs a documented maintenance command after verifying the admin face to face.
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

Staging's `workers.dev` hostname (and preview URLs) sit behind Cloudflare Access (Zero Trust free tier), so only named people can reach it. Staging never holds real personal data (D-092).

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

## D-052: Commit identities in CI and on `main` (amended by D-056 and D-113)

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

## D-056: Dependabot's commit identity in pull request checks (amends D-052; amended by D-113)

Dependabot's first pull request showed its commits are authored by `49699333+dependabot[bot]@users.noreply.github.com` and committed by `noreply@github.com` (signed by GitHub). The CI identity check accepts exactly that author-and-committer pair, and only for a pull request's own commits (`base..head`). It is never accepted on `main` or in the local check. Squash merges replace the author with the merging maintainer's noreply address, so `main` keeps to D-051. Commit metadata can be forged on any branch, so this pair is trusted only as non-personal data, never as proof of origin.

## D-057: Workers tests use `@cloudflare/vitest-plugin`, Istanbul coverage and Vitest 5 (supersedes D-030, amends D-048)

- **Harness.** API integration tests run in the real Workers runtime through `@cloudflare/vitest-plugin` (`cloudflareTest`). Cloudflare now recommends it, and `@cloudflare/vitest-pool-workers` has had no release since 0.23.0 (2026-10-07).
- **Vitest 5.** The plugin supports `vitest ^4.1.0 || ^5.0.0`, so D-030's exit condition is met. Vitest moves to the latest 5.x that satisfies the 7-day rule (5.1.2 at T0.3), pinned exactly. The Dependabot hold on Vitest is removed.
- **Coverage.** workerd does not support V8 coverage, and Vitest allows one coverage provider per run, so the whole repository uses `@vitest/coverage-istanbul`.
  - D-048's thresholds are unchanged. They also apply to `apps/api/scripts/lib` (the tested script logic, as for the root `scripts/lib`) and `packages/api-client` (generated files excluded).
  - The Worker entry shim is covered by the startup test instead.
- **Accepted risk: prerelease tooling.**
  - Current wrangler and the plugin depend on a prerelease miniflare (`5.x-beta`). miniflare's `latest` tag is still 4.x.
  - It is development tooling only, because production runs on Cloudflare's workerd.
  - It still satisfies the 7-day rule. We do not pin it directly, because it is transitive: it is held exactly by wrangler's exact dependency and by the lockfile.
  - **Exit condition:** once wrangler depends on a non-prerelease miniflare, the next wrangler update moves to it and this risk entry is closed. Until then, each wrangler update is checked for it.

## D-058: "Refuses to start" means configuration validated at global scope

- **Mechanism.** Workers has no startup hook. The Worker entry validates its environment (vars and secrets) with zod at global scope, through `cloudflare:workers` `env`, and throws on failure. workerd then never loads the script, so no request is served with invalid configuration. The deploy upload runs the global scope too.
- **No values in errors.** Errors name the failing keys and issue codes only, never values.
- **Who checks what:**
  - `pnpm check` validates every Wrangler environment's `vars` against the same schema;
  - required secrets are checked by the deploy job (T0.8), because CI holds no secrets (D-053).
- **Fallback.** If deploy-time validation proves unworkable in T0.8, validation moves to the first request and fails closed with a 503. That move needs a new entry. **Bindings moved (D-111);** the vars and secrets stay at global scope.

## D-059: The contract is generated, and so is the client

- **The contract.** `apps/api/openapi.json` (OpenAPI 3.1) is generated from the route definitions (`@hono/zod-openapi`), committed, and drift-checked in `pnpm check`. It is not served at runtime.
- **The client.** `packages/api-client` generates its types from the contract with `openapi-typescript` (types only, no runtime code), and calls the API through `openapi-fetch` (about 6 KB minified).
  - The generated file is committed and drift-checked.
  - The only hand-written code is a factory.
- **Why not Hono RPC types with shared schemas.**
  - With RPC, the web project would type-check against the API's source, its Workers ambient types (which clash with the web's DOM lib), and the hono and zod types. With the generated client, the web depends only on the contract.
  - That committed contract is the one reviewable artifact both sides must honour, and a breaking API change shows up in its diff.
  - ARCHITECTURE and D-003 already chose a generated client.
  - The RPC alternative is viable, and would remove the cost below, so this is a reasoned preference, not a necessity.
- **TypeScript 6 pin (applies D-045).** `openapi-typescript` needs the TypeScript JavaScript API, which TypeScript 7 exports only under `unstable/*`. `packages/api-client` therefore pins `typescript@6.0.x` as a dev dependency, used by the generator only. The workspace type-check stays on TypeScript 7.
  - Dependabot ignores `typescript` major updates, so the pin is not bumped to 7. Root TypeScript majors are deliberate manual updates in any case.
  - The pin is removed once a generator works with TypeScript 7.

## D-060: API error model, logging policy and correlation

- **Errors.** Every non-2xx API response is `application/problem+json` (RFC 9457), with `type`, `title` (fixed per code), `status`, a stable `code` from `packages/shared`, and `requestId`.
  - Validation errors list issue paths and codes only, never received values or validator messages.
  - Unknown errors return a generic 500.
  - A wrong method on a known path returns 404. There is no separate 405.
- **Logs.** Each log line is a JSON object, built from a typed, allowlisted event. Never logged:
  - bodies, query strings or headers;
  - IP addresses, user agents, or the request's `cf` object;
  - error messages (500s log the class name and stack frames only).
- **No invocation logs.** Workers Logs' automatic invocation logs are disabled in every environment (`observability.logs.invocation_logs: false`), because they record full URLs and request metadata.
- **Cost.** Since 2026-12-01, Workers Logs costs come under Cloudflare Observability pricing: 50 GB ingestion and 10 GB-month storage are included per billing cycle on Workers Paid. Our expected volume is well under 1 GB a month.
- **Correlation.** Every unit of work carries a `TraceContext`, whose type lives in `packages/shared`. Its fields:
  - `requestId`: a server-generated ID for this unit of work;
  - `correlationId`: the `requestId` of the HTTP request, cron run, queue message or maintenance run that started the chain;
  - `causationId`: the `requestId` of the unit of work that directly caused this one, or `null` at the start of a chain;
  - `origin`: one of `http`, `queue`, `cron` or `maintenance`. A new origin needs an entry.

  How each case works:
  - **ID format:** 32 lowercase hex characters (128 random bits), so an ID can later serve as a W3C or Sentry trace ID.
  - **HTTP:** a fresh `requestId` is used, with `correlationId` equal to it and `causationId` set to `null`. An incoming `X-Request-Id` is ignored. The `requestId` is returned as `X-Request-Id` and in problem bodies.
  - **Outbox and queues (D-027):** rows and messages store `correlationId` and `causationId`, the `requestId` that wrote them. A consumer starts a new `requestId` and keeps both stored values. The outbox sweeper re-dispatches rows with their stored IDs, never its own.
  - **Cron and maintenance runs** start a chain, like HTTP.
  - **Logs and Sentry:** every log line, and later every Sentry event as tags, carries `requestId`, `correlationId` and `causationId`.
  - **How it travels:** the context is passed explicitly through a per-request scope (`{ trace, logger }`). That keeps it visible in signatures, trivial to test, and free of any compatibility flag.
  - **Later:** Sentry's Workers SDK needs the `nodejs_als` flag. Its ticket records that change.

## D-061: Dependency install scripts for workerd and esbuild stay disabled

`workerd` and `esbuild` (pulled in by wrangler and the test plugin) declare `postinstall` scripts. Under `strictDepBuilds` (D-024), both are set to `allowBuilds: false`, because their platform binaries arrive as optional dependencies.

This holds only while `wrangler dev`, the build and the tests are shown to work without the scripts. The T0.3 pull request records the proof. If they stop working, an entry is needed before any script is allowed.

## D-062: Agreed structure, enforced mechanically

- **Principle.** Every step follows an agreed structure: no ad-hoc file placement and no one-off patterns, so expansion stays easy and failures are easy to diagnose. A new pattern, or a new kind of place, needs an entry here before its first use. The conventions are summarised in ARCHITECTURE.md §Code structure.
- **Scope, per workspace project:**
  - `apps/api` has the full structure below;
  - `packages/*` have a free layout, with only the import rules;
  - `apps/web` gets the import rules only, until T0.7 records its structure here before its first use.
  - Under `src`, only `.ts` files are allowed (and `.tsx` in `apps/web`). Any other source extension fails.
- **`apps/api` structure:**
  - **Entry:** `index.ts`, the Worker entry, and `app.ts`, the composition root.
  - **`platform/<area>`:** cross-cutting infrastructure.
  - **`modules/<domain>/`:**
    - `index.ts` is the only public entry point;
    - `routes`, `service` and `repository` are layers, each a file or a folder of that name;
    - `model` holds the module's schemas, types and config slice.
  - **`testing/`:** test-only helpers.
  - **Tests** (`*.test.ts`) sit next to their code.
  - Any file outside these places fails.
- **Import rules.** They are enforced by `pnpm architecture`, which is part of `pnpm check`, so CI fails. The rules form an allowlist matrix: an edge that is not listed is denied.
  - `index.ts` may import `app.ts`, platform, packages, and `cloudflare:workers`. It is the only file allowed to import `cloudflare:workers`, which keeps the core pure.
  - `app.ts` may import module `index.ts` files, platform and packages.
  - A module's `index.ts` may import only its own `routes`, `service` and `model`.
  - Within a module the direction is `routes → service → repository → platform/db`, with no reverse imports and no skipped layers. Every layer may import its own `model`, platform (except `db`, which is for repositories only) and packages. `model` imports packages only.
  - A module reaches another module only through that module's `index.ts`, only from its `service`, and the module graph has no cycles. Nothing inside a module imports `index.ts` or `app.ts` at the top level.
  - Platform never imports modules or the entry files.
  - `testing/` is imported only by tests. Tests may import their own module, `testing/`, `app.ts`, platform and packages. Tests may also import `cloudflare:workers` and `cloudflare:test`, which are needed to drive the Worker in workerd.
  - Packages never import apps.
- **What counts as an import.** Type-only imports, re-exports (`export * from`, `export {…} from`) and `import('…')` in type positions count exactly like imports.
  - **Allowed specifiers:**
    - relative paths that resolve inside the same project;
    - bare names of packages declared in the project's `package.json`, and only subpaths listed in the target package's `exports`;
    - `node:` built-ins, in scripts and Node-run tests (`*.node.test.ts`) only;
    - `cloudflare:workers`, as above.
  - **Rejected:** path aliases (`#…`, `~/…`, `@/…`), absolute paths, `require(` and non-literal dynamic imports. tsconfig `paths` and package.json `imports` are not used.
  - The parser strips comments and string contents first. It fails closed on any import-like token it cannot parse.
  - Each violation prints the file, the specifier, the rule and D-062.
- **Why a project script.** The rule set is small and specific, so a project script with its own tests (`scripts/check-architecture.ts`) enforces it without adding a dependency tree. That is consistent with the hygiene scripts (D-046). If the rules outgrow it, a general tool such as dependency-cruiser is the alternative.
- **Places a future entry will define:** queue consumers, cron handlers, and maintenance commands.

## D-063: Accessibility standard: WCAG 2.2 AA (amended by D-116)

From the first UI ticket (T0.7), every screen meets **WCAG 2.2 AA**, including:

- **Arabic and RTL:**
  - `lang="ar"` and `dir="rtl"`, with logical CSS properties;
  - a correct reading order, and correct announcement by TalkBack (Android) and VoiceOver (iOS) in Arabic, Western digits included.
- **Touch targets:** at least 44×44 CSS px for interactive controls. This is a **deliberate choice, stricter than WCAG 2.2 AA**: 2.5.8 (AA) requires 24×24, and 44×44 is 2.5.5 (AAA). The users are on phones, so it must not be lowered to the AA minimum without a new entry.
- **Focus, motion and errors:** visible focus, respect for reduced motion, and form errors announced and linked to their fields.
- **Verification:**
  - an automated axe check on every screen in the end-to-end tests;
  - a Playwright assertion that every interactive control is at least 44×44 (axe checks only 24×24);
  - a manual TalkBack and VoiceOver checklist for each UI ticket.

  A failure of either automated check fails the check.

## D-064: Performance budgets, made concrete (amended by D-119)

These are field targets at the 75th percentile, on a mid-range Android phone over 4G, from the first UI ticket onward.

- **Core Web Vitals:**
  - **LCP:** 2.0 s is the goal and 2.5 s is the failing threshold. The 2.0 s in ARCHITECTURE becomes the goal.
  - INP < 200 ms.
  - CLS < 0.1.

  **Why two LCP values:** the API and the database sit outside Jordan, and a first visit loads the whole app. That makes 2.0 s tight over 4G, and a target that is routinely missed gets ignored.
- **How field data is collected:** not decided yet. T0.7 or T0.8 chooses a real-user monitoring source and records it in an entry. The chosen tool must pass the data-protection gate: no personal data and no third-party tracking.
- **`apps/web` JavaScript (gated by `pnpm budgets`; every cap is a gzip-compressed size):**
  - **Each role's first load:** the entry plus that role's layout chunk, at most 100 KB. The login, parent, student and teacher paths are each gated. The admin path gets its own cap of 150 KB, because admins work on better connections and the admin code never loads for other roles.
  - **Each lazily loaded route chunk:** at most 50 KB, so a navigation stays under about 150 ms of main-thread work and one short transfer on the same phone.
  - **Why these numbers:**
    - a mid-range phone spends roughly 1 ms of main-thread time per KB of uncompressed JS, and 100 KB gzip is about 300–350 KB uncompressed;
    - over 4G from Jordan, the transfer plus a few round trips costs a few hundred ms;
    - together that leaves room within the LCP target for the HTML, the Arabic font and one API call.
- **API (Worker wall time, D-023):**
  - p95 < 150 ms for reads, and < 250 ms for writes. These are kept from ARCHITECTURE.
  - **Why:** the Worker runs next to the database (D-026), so one batched query per screen costs a few ms. The region itself is open and is set by the data-protection gate (D-038). The API and the database sit outside Jordan in every candidate region, so the server budget is kept small, leaving most of the LCP budget for the network.
  - Password-hashing endpoints are exempt, and T0.5 sets their target.
- **API bundle:** the gzip-compressed size of the Worker bundle, including any wasm, is capped at its measured size at T0.3 plus 25%. The cap protects cold-start time.
  - A ticket that legitimately grows the bundle (for example, password-hashing wasm in T0.5, or the Sentry SDK) re-baselines the cap in its approved plan, with the reason.
  - The cap never exceeds 150 KB without a new entry.

## D-065: Overrides for vulnerable transitive dependencies

When a dependency pins a vulnerable transitive package exactly, a pnpm `overrides` entry in `pnpm-workspace.yaml` replaces it with the first fixed version.

- **Version rules.** The fixed version is pinned exactly and must satisfy the 7-day rule (D-024). If it is too new, the D-024 exception process applies.
- **Each entry** names the advisory and the parent that pins the vulnerable version. It is removed once the parent ships a fixed version.
- **Checks.** The override must keep `pnpm check` green.
- **First use:** `ws` 8.23.0 for GHSA-37g9-w4hg-h9qr (high). miniflare 5.20261127.0-beta pins `ws` 8.21.0, and miniflare is used only in dev tooling, through wrangler and the test plugin. Removed with wrangler 4.176.0, whose miniflare asks for `ws` 8.23.1.
- **In use since 2027-01-01:** `ws` 8.23.4 for GHSA-25qv-j4h4-x525 and GHSA-w7p6-25gg-jppr (high), because miniflare 5.20261216.0 pins 8.23.1. It is used only in dev tooling.

## D-066: Batch autonomy with decision tiers (replaces per-ticket approval) (amended by D-104 and D-116)

**Goal:** fewer stops and less waiting on the maintainer, with no drop in planning or review quality. An independent reviewer replaces the maintainer as the per-ticket gate. The maintainer gates batches and one-way decisions. Applies from the first batch after T0.3.

- **Batches.** Work is planned in batches of tickets. One batch-plan document gives, for each ticket: the scope, the acceptance criteria, and the threat, performance and test notes, plus the order and the dependencies. An Opus reviewer reviews it, then the maintainer approves it once.
  - The batch plan lists every T3 decision it needs. The maintainer's approval of the plan approves those decisions as written; any deviation from them is T3 again.
- **Per ticket.** Each ticket gets a short plan and an independent review before coding: Opus for security-relevant or non-trivial tickets, Sonnet for small ones. The reviewer's approval means go.
  - Who drafts and builds is set by D-090.
- **Decision tiers.** When unsure of the tier, use the higher one.
  - **T1, decide and log:** reversible choices inside existing decisions and standards. Recorded in DECISIONS.md when they set a pattern.
  - **T2, decide with reviewer concurrence:** reversible changes to a recorded decision, a new dependency or pattern, a budget or limit change. Flagged in the batch report for the maintainer's retroactive veto.
  - **T3, stop that ticket and ask:** one-way or high-stakes. Data model, migrations and retention; authentication, sessions or cryptography; anything that weakens a security control; data region or data protection; product scope or behavior; cost increases; install scripts; destructive or irreversible GitHub or Cloudflare actions; anything touching production. A UI design approval is always T3.
- **Questions never idle the session.**
  - A T3 question is queued, its ticket is parked on its branch, and work continues on the next unblocked ticket.
  - For T1 or T2 uncertainty, take the most reversible option and mark it "provisional" in DECISIONS.md.
  - The maintainer is notified only when a T3 question blocks all remaining work, or when the batch is done.
- **Merging.** Each ticket is its own squash-merged pull request. It may be merged without the maintainer when CI is green, the independent review approved, the evidence is attached to the pull request, and the ticket contains no unapproved T3 item. Until T0.8 nothing deploys, so a bad merge is a revert.
- **Stop conditions** (stop and report):
  - a security finding of medium severity or higher;
  - the same CI failure three times;
  - the reviewer and the implementer disagreeing twice on the same point;
  - scope growing beyond the approved batch plan;
  - evidence that an earlier decision was wrong.
- **Batch report:**
  - the done items, each with its pull request and evidence;
  - the decisions taken, one line each, with the tier and how to revert;
  - the provisional choices;
  - the questions as one numbered list, with options and a recommendation;
  - the next proposed batch.
- **Unchanged:** every existing standard and gate, the agreed structure (D-062), the WSTG gates, the credential rules, and UI designs presented for approval before any UI ticket is built.

## D-067: The data-protection gate blocks real personal data, not T0.4 (amends D-018)

The data-protection gate no longer blocks T0.4 onward. It now blocks loading any real personal data: the pilot, production use, and any import of real records.

- Until the gate closes, every environment holds synthetic data only. Seeds and fixtures never contain real names.
- The gate's outcome is still recorded in DECISIONS.md, and it may override the provisional entries D-068 to D-070.
- Changing this entry is T3 (D-066).

## D-068: D1 created with `jurisdiction=eu`, provisional (amends D-038)

The staging and production D1 databases are created with `jurisdiction=eu`.

- **Provisional until the gate closes.** A jurisdiction can only be set when a database is created.
- If the gate requires a different region, deleting and recreating a database is a destructive Cloudflare action. It goes to the maintainer as T3, even when the database is empty.
- The R2 jurisdiction (D-038) stays open. It is decided when the first ticket that needs R2 is planned.
- Changing this entry is T3 (D-066).

## D-069: Data minimisation, provisional schema (amended by D-119)

- **A student record** holds only the name, the section and the link to the guardian account. No date of birth, national ID, address or phone number.
- **Gender** stays modelled as already decided (DOMAIN.md).
- **Accounts** hold only what authentication needs.
- Adding any personal field later is T3. Changing this entry is T3 (D-066).

## D-070: Deletion model: anonymisation and hard deletion (replaces "never hard-delete", refines D-020)

- The schema supports both anonymising and hard-deleting a person's data. The retention period is set later, as configuration.
- Audit and history records reference people by ID, never by copied personal data. Anonymising or deleting a person never breaks audit integrity and never leaves personal data behind in the history.
- Sections are not personal data and are still archived rather than deleted.
- This replaces the DOMAIN.md invariant that people and historical records are never hard-deleted. The mechanics are designed in the T0.4 plan.
- Changing this entry is T3 (D-066).

## D-071: R2 also created with `jurisdiction=eu`, provisional (amends D-068)

R2 buckets are created with `jurisdiction=eu`, provisionally, on the same terms as D1 in D-068: the gate may change it, and deleting or recreating a bucket goes to the maintainer as T3. The maintainer creates the staging and production resources, each command pinned to the account (one account since D-092), and shares the IDs. No token is handed to the implementer.

## D-072: Data access without an ORM

Approved in the batch-1 plan.

- **Migrations:** wrangler's built-in D1 migrations, forward-only SQL files in `apps/api/migrations/`, with state in wrangler's `d1_migrations` table. Migrations keep the schema compatible with the previous release (expand/contract). Remote apply runs only from CI (T0.8).
- **Migrations lock:** `apps/api/migrations/migrations.lock.json` records the SHA-256 of each migration. `pnpm contract` fails if an existing migration is edited, removed or renamed, or if a new one is not locked.
- **Queries:** a `sql` tagged template produces branded statements whose values are always bound parameters. There is no raw-SQL API. Repositories receive a typed `Database` (`platform/db`) and parse rows with zod.
- **Why not Drizzle:** drizzle-kit needs an install-script exception (D-061), its documentation points to a 1.0 release candidate, and the API bundle has little headroom (D-064).
- **New places, pattern and edges (D-062):**
  - `apps/api/migrations/` holds only `NNNN_name.sql` migrations, the lock and a README. `pnpm architecture` enforces this.
  - Modules receive platform services through `register(app, deps)`, built once in the composition root. Services pass `deps.db` to their repositories.
  - `platform/http` may import `platform/db`, to name the `Database` type in `AppDeps`. `testing/` may import `platform/db`.
  - Vitest setup files, `testing/*.setup.ts`, may import `cloudflare:*` like tests.
  - The top-level D1 binding is local-only, with the all-zero ID. An explicit ID stops wrangler from provisioning a database automatically, which would happen without the EU jurisdiction. Until the maintainer sent the real IDs, staging and production were parked in the config check; D-093 removed that list.
- **T0.4 creates no table.** The first migration arrives with the first table in T0.5a. The migration wiring is proven by applying a fixture migration in workerd, and through `wrangler d1 migrations apply` locally.

## D-073: Login codes are 8 random digits (amended by D-121)

Login codes (D-007) are 8 digits from a CSPRNG, never sequential, and never reused. Retired codes are kept with no link to a person. The login screen uses a numeric input mode on mobile.

## D-074: Minimum password length 8 (a recorded deviation from NIST SP 800-63B-4)

NIST SP 800-63B-4 (2025) asks for at least 15 characters for a single-factor password. We keep a minimum of 8 for non-admins.

- **Why:** ASVS 5.0 Level 2, our target, accepts 8, and most users are children.
- **Compensating controls:**
  - Argon2id (D-034);
  - per-account throttling that runs before any hashing (D-025, D-075);
  - the breached-password list (D-076).
- **Rules:**
  - Passwords are NFKC-normalised, and length is counted in code points: at least 8, at most 128.
  - There are no composition rules.
  - Passwords are checked against the blocklist and context words.

## D-075: Throttling without a hard lock, plus a failure-pattern alert

Login codes are printed on paper, so a hard lock would let anyone deliberately lock a child out.

- **Throttling:** 5 free attempts, then delays that double from 1 minute to a 15-minute cap. That limits guessing to about 96 attempts a day per account. The counter resets on a successful login or after 24 hours without a failure.
- **Alert (T2 threshold):** when an existing account reaches 20 failures within a rolling 24 hours, one `account.failure_pattern` audit entry is written per 24 hours. The admin view shows it once it exists. Unknown codes are only logged.
- Supersedes the hard-lock-at-100 option in the batch-1 plan draft.
- **Note (T0.6, D-087):** `account.locked` and `account.unlocked` are not written, because nothing locks; `account.failure_pattern` is the alert.

## D-076: Breached passwords: offline top-100k list only

New and changed passwords are checked against an offline list of the 100,000 most common breached passwords, stored in D1 and generated by a pinned, checksummed script. No third-party check exists in any form, including a disabled one. Adding one later is T3. Until then, ASVS 6.2.12 is met only to the extent this list covers it.

## D-077: Rule for raising `cpu_ms` (amended by D-130 for the jobs Worker)

`limits.cpu_ms` applies to the whole Worker, so raising it loosens D-033 on every route. It is set to twice the measured CPU time of a login in workerd, never above 300 ms, and the measurement is recorded when T0.5a sets it.

## D-078: API bundle ceiling 200 KB (supersedes D-064's 150 KB ceiling) (amended by D-119)

Argon2id wasm (T0.5a) and the MFA libraries (T0.5b) do not fit under 150 KB gzip. After T0.5b, the cap is set to the measured size plus 25%, never above 200 KB gzip, citing the measurement. Exceeding the cap means stop and ask. A higher ceiling needs a new entry.

## D-079: Batch 1 split and order, and the placement measurement moves to T0.8

- T0.5 is split into T0.5a (password authentication and sessions) and T0.5b (admin MFA and recovery). The order is T0.4 → T0.5a → T0.6 → T0.5b.
- **Amends D-049 (T1):** a `Refs:` ticket ID may carry one lowercase letter for a split ticket's part, for example `Refs: T0.5a`. The commit-message check enforces it.
- Admin login is refused in every environment until T0.5b merges. A user holding the admin role gets the admin lifetimes and mandatory MFA, whatever their active role.
- The T0.5b MFA design and the T0.7 UI design go to the maintainer before they are built.
- **Deviation from D-026:** D-026 chose the Worker's placement by measurement in T0.4. Measuring needs a deployed Worker, so it moves to T0.8. A D1 jurisdiction overrides D1 location hints, while Worker placement is a separate setting.
- **Placement options in wrangler 4.169.0** (a documentation check of the pinned config schema): `placement.mode` `smart` (optionally with a `hint`), or `targeted` with a `region`, `host` or `hostname`. Targeted placement needs no traffic to learn, so it is the first candidate for T0.8's measurement against Smart Placement.

## D-080: Authentication request pipeline, configuration and the session port (T0.5a)

- **CSRF (T1, pattern):** every non-GET/HEAD/OPTIONS request must carry `Origin` equal to `APP_ORIGIN` exactly; a present `Sec-Fetch-Site` must be `same-origin`; with no `Origin`, `Sec-Fetch-Site: same-origin` is required. It runs before the session lookup and before the body is read. `SameSite=Lax` stays as the second layer.
- **Config pattern (T1):** `AppDeps = { config, db, passwordHasher, loginIpLimiter }`. Non-secret settings (including `APP_ORIGIN`) are Wrangler `vars`; secrets (`AUTH_THROTTLE_KEY`) are declared in `secrets.required` and validated with the vars at startup. `parseVars` (vars only) serves the config check; `parseConfig` adds the secrets.
- **Session port (T1, pattern):** `platform/http` declares `SessionResolver`; the composition root wires the accounts module's `createSessionResolver`. Platform never imports a module. Resolution is lazy and memoised per request, so a route with `access: 'public'` never reads the session table. The guard is attached through `defineRoute`'s `middleware`.
- **Access kinds:** `public` or `authenticated`, plus `duringPasswordChange` and `reauthWithinMs` (D-040's 5-minute window). Admin sessions are refused until T0.5b.
- **Problem codes added:** `unauthenticated`, `forbidden`, `invalid_credentials`, `too_many_attempts`, `password_change_required`, `reauth_required`, `cross_origin_request`, `password_rejected`, `service_busy`, `admin_login_unavailable`.
- **GET writes nothing:** the session touch (at most one `UPDATE sessions` per 5 minutes) is the single platform-owned exception. `get-no-write.test.ts` drives every GET and HEAD route through a recording database and fails on any other write.
- **Revert:** replace the origin check with a token scheme (needs a new entry).

## D-081: Argon2 library (T2) and the RFC 9106 test-vector substitution (T2)

- **Library:** `@phi-ag/argon2@0.6.4` (reference C implementation as wasm, MIT, no dependencies, no install scripts, SLSA provenance). Verification recomputes the hash from a strictly parsed PHC string and compares bytes in constant time; only m=7168, t=5, p=1, argon2id v=19 is accepted, so a tampered stored hash cannot become a resource lever.
- **Substitution:** RFC 9106 section 5.3 needs a secret key and associated data, which this API does not expose. The tests use the reference implementation's published argon2id vector and a bit-for-bit cross-check against Node 26's OpenSSL `crypto.argon2` at D-034's parameters (`password-hasher.node.test.ts`).
- **Instance:** one per isolate, created at global scope, discarded and rebuilt after any throw. A per-instance cap (default 4) on hashes in flight returns `503 service_busy`.
- **Revert:** swap the implementation behind `PasswordHasher`; stored hashes keep verifying if the parameters match.

## D-082: D-077 applied: `cpu_ms` = 80 (T2), D-078 bundle note

- Measured in Node V8 with the same wasm (workerd's clock does not advance during CPU work): warm p50 16.4 ms, maximum 18.9 ms over 30 runs; a cold first hash in a fresh process 24.1 to 31.8 ms, with instantiation 1.5 to 8.3 ms. D-077 gives 2 x (32 + overhead), about 70 ms, rounded to **80 ms** in every environment (below the 300 ms maximum). T0.8 re-measures on a deployed Worker.
- **Revert:** set `limits.cpu_ms` back; `pnpm contract` checks every environment.
- The API bundle size after T0.5a is recorded in the batch report; the cap moves under D-078 only after T0.5b.

## D-083: Residual risk of the failure-pattern alert and the throttle (note on D-075)

- The alert is logged once per 24-hour window and only for an existing account, so it cannot be used to probe which codes exist. The throttle is keyed by an HMAC of the login code under `AUTH_THROTTLE_KEY`, so the table holds no login codes.
- **Order of work (review of T0.5a):** the hash slot is taken before the throttle is charged, so a `503 service_busy` costs the user no attempt. B1 still holds: at most five attempts reach the hash. A request that is then throttled holds a slot only for the charge's database round trip, and the per-IP limit bounds how often an address can do that.
- **Same limits everywhere:** `/reauth` and `/password` apply the per-IP limit like login (skipped without `CF-Connecting-IP`), and the verifier runs one derive at the current parameters even for a corrupt stored hash, so every credential check costs one derive.
- Residual: an attacker can keep one code permanently delayed (the deliberate trade against a hard lock, D-075), and unknown codes create throttle rows. Rows older than 24 hours are removed by housekeeping on login, and daily by `accounts.cleanup` (D-107).

## D-084: Two new places: `testing/*.workerd.ts` and `scripts/maintenance` (T1, pattern; amends D-062)

- `apps/api/src/testing/*.workerd.ts` are test helpers that may import `cloudflare:workers`, `cloudflare:test` and the entry app. They are excluded from the Node typecheck and imported only by tests that run in workerd.
- `apps/api/scripts/maintenance/*.ts` are operator commands (the first is `bootstrap-admin.ts`). They are not part of the Worker and are not checked by `pnpm architecture`; they may import `platform/crypto`, `platform/db/sql` and Node built-ins only, and keep their logic in `scripts/lib/` with tests. They run against the local database; remote use is a T0.8 decision.

## D-085: Breached-password data load is a T0.8 blocker (note on D-076)

- The checker, the table (empty, migration 0003) and the generator (`apps/api/scripts/blocklist.ts`, pinned `--sha256`, output `NNNN_password_blocklist_data.sql`) ship in T0.5a. The list itself needs the maintainer's approval of its source and a download, so it is not loaded. Until it is, only the context rules apply. The load must happen before the first deploy that accepts real users.

## D-086: Deny-by-default access declaration and ownership policies (T0.6)

- **Declaration:** every route declares `access: 'public'` or `{ roles, ownership, duringPasswordChange?, reauthWithinMs? }`. A route with path parameters must name an ownership policy; `ownership: { none: reason }` is allowed only without path parameters and with a non-empty reason. Empty, duplicate or unknown roles, and a missing ownership, fail at load time. The guard order is 401, forced password change, role (403), re-authentication.
- **Ownership:** `ownershipPolicy` and `requireOwned` live in `platform/http/ownership.ts`. A resource the caller may not reach answers 404, the same as a missing one, so IDs cannot be probed.
- **Matrix:** access cases are data in a module's `access.cases.ts`, run by one runner (`access-matrix.test.ts`); `route-inventory.test.ts` fails when a route has no cases. Cases for admin expect 401 until T0.5b lifts the admin-login refusal.
- **Roles and sessions:** `grantRole`, `revokeRole` and `eraseAccount` each delete the account's sessions in the same batch. A source scan (`roles-guard.node.test.ts`) fails on any other writer of `account_roles`.
- **Revert:** relax the declaration type; the load-time checks and the matrix are the safety net and go with it.

## D-087: The audit module (T0.6; Q3 and Q4 approved by the maintainer, Batch 1 answers 1 and 2)

- `modules/audit` owns `audit_log` (migration 0004): STRICT, append-only. `details` is valid JSON of at most 1024 characters (SQLite `length()` counts characters), built only from typed `detail` builders (ids, enums, ints, booleans, times), so free text and personal data cannot enter. `actor_id` is null (maintenance) or a 32-character hex ID.
- **Append-only in the database:** triggers abort `UPDATE` and `DELETE`. **Approved (Q3):** a third trigger aborts `INSERT OR REPLACE` over an existing ID, which would otherwise bypass the other two. **Approved (Q4):** the exact columns, CHECK constraints and the 1024-character cap.
- **Actions (Q9; T2, flagged for veto):** `account.created`, `account.password_changed`, `account.failure_pattern`, `session.role_switched`, `person.anonymised`, `person.deleted`. `account.locked` and `account.unlocked` are dropped (D-075 has no lock); `account.failure_pattern` is the alert. `account.role_granted` and `account.role_revoked` are registered by the first caller of `grantRole`/`revokeRole`.
- **Failure pattern (Q8; T2, flagged for veto):** written as a second guarded write from login and reauth, at most once per 24 hours (`FAILURE_PATTERN_DEDUP_MS`). It records an observed outcome, not a change. If the write fails, the 401 still goes out and an `audit.write_failed` event is logged, so a database fault never turns a wrong password into a 500 that only existing accounts can produce.
- In the Worker, the only code that writes `audit_log` is one `INSERT` in the audit repository, enforced by `sql-scan.node.test.ts`. The other writers are the maintenance commands: the first-admin bootstrap (`scripts/lib/bootstrap.ts`), which records `account.created`, and MFA break-glass (`scripts/lib/break-glass.ts`, D-097), which records `mfa.break_glass`; scripts are outside the scan and are reviewed. `auditEntry` also refuses a subject, actor or request ID that is not a 128-bit hex ID, so no name can reach the ID columns. Application SQL never contains DROP, ALTER, PRAGMA or REPLACE (R3), so the triggers cannot be removed by a code path.
- **Revert:** a new migration is required (forward-only); the module can be left in place unused.

## D-088: Batch contributions and `auditEntry` (T0.6)

- A service that changes data and must audit it builds its statements and an `auditEntry(scope, entry, { onlyIf, subject })` statement, and commits both in one `Database.commit` (one D1 `batch()`), so the change and its audit row stand or fall together.
- `onlyIf` is a guard in the INSERT's `WHERE` (for example `sessionExists`), not `changes()`, so an earlier statement that matched nothing writes no audit row (R2). `subject` may be a scalar subselect whose NOT NULL abort rolls the batch back when a race changed the row (R1).
- **Revert:** services may call the audit repository's input type directly; the pattern is a convention enforced by tests, not by types.

## D-089: The erasure contract (T0.6; T2 items flagged) (amended by D-119)

- **Transitions:** only `active → anonymised` and `active → deleted` are implemented (D-070). Every other transition, including repeats and `anonymised → deleted`, is refused with `ErasureRefusedError('transition_not_allowed')`, fail closed, with no write and no audit row. The maintainer kept `anonymised → deleted` refused (Batch 1 answer 3); a later ticket adds it with its own audit action.
- **One batch:** `people` (`markErased`, guarded `status = 'active'`), every participant's statements, and the audit entry commit in one `batch()`; any failure rolls back all of it. This was proven first (gate test in `d1-behaviour.test.ts`) and again on the real schema (`erasure.test.ts`).
- **Participants:** `platform/erasure/participant.ts` is the port: a name, the person-linked columns it owns (kinds `subject`, `actor`, `reference`), and `anonymise`/`hardDelete` statement builders. `accounts` and `audit` are the participants today. Names must be unique machine names (`NAME_PATTERN`: lowercase letters, digits and hyphens), checked by character set rather than against a list, so a new participant needs no edit to the audit module (T2, flagged; changed after the implementation review).
- **Coverage check:** `erasure-coverage.test.ts` reads `pragma_foreign_key_list` over the migrated schema and fails when a column that references `people` is not claimed by a participant. `erasure-scan.test.ts` plants a marker in every claimed column and proves erasure removes or detaches it.
- **Places (T2, flagged):** `platform/erasure` (may import `platform/db`); a `test-support` place kind inside each module (`modules/<m>/`), holding exactly two file names: `access.cases.ts` (D-086) and `erasure.fixture.workerd.ts`, imported only by tests and `testing/`; `testing/` helpers may import the root devDependencies (Vitest lives there), like test files.
- **D-084 amendment (T2, flagged):** `apps/api/scripts/lib/bootstrap.test.ts` may import the audit module's `model.ts`, to validate the `account.created` entry the bootstrap writes against its registered `details` schema.
- **Revert:** new participants and transitions are additions; narrowing needs a new entry.

## D-090: Security-critical work is drafted and built by the main model (amends D-066)

In Batch 1, Sonnet implemented T0.5a and T0.6 and drafted the T0.6 plan and the T0.5b design. Opus reviewed all of it (Batch 1 report), but that broke the maintainer's standing rule, and a note kept outside the repository does not carry across sessions. The rule is now written into CLAUDE.md:

- Security-critical plans and implementation are drafted by the main model, never delegated to Sonnet.
- Sonnet only gets low-risk, well-specified execution.
- D-066's reviewer rules are unchanged.
- **Revert:** a new entry.

## D-091: The maintainer's answers to the Batch 1 report

Recorded once here; the tickets that apply them cite this entry.

- **T0.6:** the third audit trigger and the `audit_log` columns are approved (D-087). `anonymised → deleted` stays refused; a later ticket adds it with its own audit action (D-089). No veto on the T2 items of D-080 to D-089.
- **Logout:** ends the current session only. "Sign out everywhere" is a later ticket.
- **Environments:**
  - Staging stays on its `workers.dev` subdomain behind Cloudflare Access.
  - The production domain, and with it the production WebAuthn RP ID, stay open for the T0.8 plan.
  - Remote use of the first-admin bootstrap is decided in T0.8.
  - Device-recognition cookies come later, only if needed.
- **Breached-password list:** the download is approved at the exact commit offered in the Batch 1 report, with its hash pinned in the generator (D-076, D-085).
- **T0.5b design approved,** with these conditions:
  - **Our own WebAuthn verifier**, not a library (ES256 and RS256 on WebCrypto, per the design). It needs:
    - real-browser registration and assertion vectors from at least Apple (iCloud Keychain), Android (Google Password Manager) and Windows Hello (RS256);
    - a checklist that maps every verification step of WebAuthn Level 3 §7.1 (registration) and §7.2 (authentication) to the code line and the test that covers it, with a stated reason for each step skipped;
    - fuzz or property tests showing that the CBOR, COSE and authenticatorData parsers reject malformed, truncated, oversized and trailing-byte input without an unhandled error;
    - strict checks of type, challenge (single use), origin, rpIdHash, the UP and UV flags and the algorithm allowlist;
    - implementation by the main model, then an Opus review, then the WSTG ATHN gate.
  - **Synced passkeys** are accepted; the residual risk is recorded with T0.5b.
  - **Either factor at login.** Every login completed with TOTP writes its own audit action and raises a notice the admins can see. TOTP's live-relay phishing risk is recorded.
  - Every other design question and every T2 item of the design is approved as recommended. A bundle over 200 KB means stop and ask.
- **T0.7 design approved,** with one change:
  - **Icons:** every emoji is replaced by one consistent, licence-clean SVG icon set that matches the visual direction (the choice is recorded with T0.7). Directional icons are mirrored for right-to-left, and a check fails the build when an emoji appears in UI strings or components. The mockup is updated and the batch report shows it before and after. No new approval round.
  - **Also approved, as recommended in the design:**
    - the font plan: IBM Plex Sans Arabic, subset, falling back to system fonts if too large;
    - light mode only;
    - the install guidance in T0.7, shown collapsed on the iOS login screen;
    - real-user monitoring deferred to T0.8;
    - an `apps/web` structure entry;
    - `ar-JO` dates with Western digits;
    - neutral address;
    - the navigation: a bell-only inbox, «النتائج» for parents and students, «الإعلانات» for the admin.
  - **Logo:** the centre has one, to come later. Until then the typographic mark is used, in a slot designed so the logo replaces it without layout changes.

## D-092: One Cloudflare account for staging and production (T3, decided by the maintainer; supersedes D-029, amends D-033 and D-042; amended by D-104)

**Choice:** staging and production share one Cloudflare account, on one Workers Paid plan (about $5/month). Each environment keeps its own Worker, D1 database, R2 buckets and API tokens.

**Why:** cost.

- A second Workers Paid plan is not justified at this scale.
- Staging cannot use the Free plan, because login does not fit Free's 10 ms CPU limit (a cold Argon2 hash takes up to about 32 ms, D-082).

**Residual risk, accepted explicitly:**

- Workers and D1 API token permissions are account-wide, and no token can be scoped to one Worker or one database.
- So a stolen staging token could technically reach any production resource: code deployed to production's Worker reaches all its bindings, secrets and buckets, and the D1 database is reachable directly.
- The mitigations below reduce the likelihood; they do not remove the impact.
- R2 tokens can be scoped to single buckets, and the backup bucket's token is scoped that way (D-028). That does not limit a token that can deploy Worker code.
- The weekly off-platform backup copy (D-028) remains the only copy that survives a compromise of the account.

**Mitigations (T0.8 acceptance criteria):**

1. **Deploy control** (the most important):
   - Production deploys only through the GitHub Environment `production`. It requires the maintainer's manual approval and runs only from `main`.
   - The production token is stored only in that environment.
   - Staging deploys only from `main`, through its own environment and with a separate token.
   - No workflow deploys from a pull request, and no workflow that holds a token runs on pull requests.
2. **Human-error guards:**
   - The top-level Wrangler configuration never targets a deployed environment. A command without an explicit `--env` runs locally only, and a check proves that.
   - Every production data operation (migrations, deletes, data fixes) goes through a guarded script that requires typing the environment name to confirm. It runs as a manually started (`workflow_dispatch`) job in the `production` GitHub Environment: the operator types `production` as an input, and the environment approval still applies. So remote migrations still run only from CI (D-072). The job runs only a committed, reviewed SQL or script file; its inputs carry only the confirmation and the file path, never data, because run logs of a public repository can show inputs (D-043).
   - The guarded migration script records a D1 Time Travel bookmark before every production migration (`wrangler d1 time-travel info`), and the bookmark is kept with the deploy record.
3. **Resource separation:**
   - Each environment has its own Worker, D1 database and R2 buckets, named unambiguously (below).
   - Staging sits behind Cloudflare Access and holds synthetic data only (D-042).
   - Rate-limit namespaces are account-wide: two bindings with the same `namespace_id` in one account share counters, even across Workers (Cloudflare's rate-limit binding documentation). So each environment gets its own `namespace_id`.
   - Production's `workers.dev` route and preview URLs are off. Production is served only from its custom domain.
4. **Account hygiene:**
   - Interactive Wrangler logins are for creating resources only, never for production data operations, and are logged out after use. The maintainer observed that the interactive OAuth login carries very broad scopes, including billing write; that is why CI uses only narrow, expiring API tokens.
   - API tokens are least privilege and per environment. Each has an expiry where practical, and they are rotated on a schedule (`docs/operations/cloudflare-account.md`).
   - The Cloudflare login has two-factor authentication, and the account has no other members.
   - Usage and billing alerts are set (D-033).

**Resource names:**

| Resource            | Staging                       | Production                       |
| ------------------- | ----------------------------- | -------------------------------- |
| Worker              | `dar-alwaqar-api-staging`     | `dar-alwaqar-api-production`     |
| D1                  | `dar-alwaqar-staging`         | `dar-alwaqar-production`         |
| R2, files           | `dar-alwaqar-staging-files`   | `dar-alwaqar-production-files`   |
| R2, backups (D-028) | `dar-alwaqar-staging-backups` | `dar-alwaqar-production-backups` |

- Every D1 database and R2 bucket uses `jurisdiction=eu`, provisionally (D-068, D-071).
- The account ID is not committed. Commands and CI read it from `CLOUDFLARE_ACCOUNT_ID`.
- All six resources were created by the maintainer, pinned to the account, and verified as `eu` and empty.

**Changes to other entries:**

- **D-029** is superseded. The maintainer's instruction cited D-017, but the two-account design was D-029; D-017 is unchanged.
- **D-029's accepted trade-off carries over:** staging runs on `workers.dev` and has no zone-level settings, such as the edge rate-limit rule, so the edge configuration is verified on production by an external scan (T0.8).
- **D-033:** its controls apply to the one account.
- **D-042** no longer depends on D-029. Staging still sits behind Access.
- **Cost:** about $5/month for the stack, plus a domain later (ARCHITECTURE).

**Revert:** moving staging to its own account later is a new entry, and its cost is a second Workers Paid plan.

## D-093: The staging and production D1 bindings and the one-account config rules (T0.4 follow-up; T1, amends D-042 and D-072)

The maintainer created both databases (`jurisdiction=eu`, D-071), and the bindings are in `wrangler.jsonc`. The parking list is gone, so a missing `DB` binding fails `pnpm contract` in every environment.

**New config rules (`pnpm contract`):**

- Deployed environments: `DB.database_id` is a real UUID, never the all-zero ID, and `DB.jurisdiction` is `"eu"`. With an explicit ID the key only matters if wrangler ever provisions the database itself, so it is a fail-safe.
- Production sets `workers_dev: false` and `preview_urls: false`, and staging sets `preview_urls: false`. An absent key fails, because no default is assumed.
- The top level, staging and production share one account (D-092). They never share:
  - a Worker name;
  - a database name or ID (compared case-insensitively);
  - any rate-limit `namespace_id`, because namespaces are account-wide (a namespace repeated inside one environment fails too).
- A cross-environment rule fails closed when an environment lacks the binding it compares.
- Messages name the rule and the environments, never a value.

**Choices:**

- Rate-limit namespaces: `1000` for the local top level, `1001` for production and `1002` for staging. The check proves that the three differ, not that nothing else in the account uses them. No other Worker exists in the account.
- The top level sets `workers_dev` and `preview_urls` off, so a Worker deployed from it by mistake is not reachable on `workers.dev`.
- **Known gap, closed in T0.8:** a bare remote `wrangler deploy` would still upload a Worker named after the top level. T0.8 adds the check that no deployed target exists without `--env` (D-092).
- **Amends D-042:** staging serves `workers.dev` with preview URLs off, which is less surface; preview URLs can be turned on later behind Access. The Access policy is set in the dashboard, not in code, and must exist before the first staging deploy (a T0.8 gate).

**Deferred to T0.8:** verifying the trigger migration on the remote staging database. Remote migrations run only from CI (D-072, D-092), and CI gets its token in T0.8.

**Revert:** restore the parking list and remove the rules; `pnpm contract` shows what depends on them.

## D-094: The second-factor step, its access kind and the accounts port (T0.5b phase 2; T2, design-approved, provisional until the T0.5b merge)

The approved T0.5b design (D-091) names these patterns; this entry records them before their first use (D-062).

- **A `pending` access kind.** `defineRoute` takes `access: { pending: 'verify' | 'enroll' }`. Such a route is reachable only with a live `mfa_pending` row behind the `__Host-mfa` cookie (Secure, HttpOnly, SameSite=Strict, Path=/, 256-bit token, SHA-256 at rest). A session never reaches it, and a pending step never reaches a session route.
  - The guard answers 401 without a step and 403 for a step of the other purpose; both refusals clear the cookie.
  - Platform declares the `PendingResolver` port in `platform/http/pending.ts`; the mfa module implements it; `app.ts` wires it after the session middleware. Resolution is lazy, so other routes never read the table.
  - The route inventory keeps a reviewed list of pending routes, and the access matrix has a `pending` mode.
- **The `SecondFactorGate` port.** Accounts declares it in `service/second-factor.ts`; mfa implements it; `app.ts` passes the factory into `createAccountsModule`. The option is required, so no composition can drop it.
  - The port returns statements for accounts' own batches (login, logout, password change), so accounts runs every batch and never writes an mfa table. The statement type is aliased in accounts' repository (`BatchStatement`), following `AuditStatement`, because services may not name `platform/db`.
  - The pending INSERT is conditional on the MFA phase that was read, and the cap's DELETE runs only if that INSERT happened. If the phase changed before the commit, nothing opens and the login answers 503 with `Retry-After`.
  - A step nothing could complete (no factor and no usable code) is refused like a missing grant: fail closed.
  - API code may write `mfa_state` only with a literal `active` or `recovering` phase (`WritablePhase`), never a bound value; a source scan enforces it. Only the maintenance commands write `awaiting_first_enrolment`.
- **`sessions.mfa_at`.** A session of an account holding the admin role resolves only with `mfa_at` set, whatever its active role. Its absolute life is `min(stored, mfa_at + 7 days)`. Every rotation copies `mfa_at`. This replaces T0.5a's `allowAdmin` switch, which is deleted.
- **Login for an admin holder:** 202 `{ stage, factors }`, the pending cookie, `Cache-Control: no-store`, no session. A presented session is ended and its cookie cleared in the same response (two `Set-Cookie` headers). With no MFA grant: 403 `mfa_grant_required`. On the 403 and the 503, the presented session and step are ended too and both cookies cleared. `admin_login_unavailable` stays in the code list, never emitted.
- **Integrity CHECKs added to migration 0005 after review, before it reached any remote database** (it was re-locked): active MFA has an activation time; recovery codes never expire and the enrolment code always does; a pending step expires after it was created; a challenge never outlives its step.
- **An admin password change** stores an absolute expiry no later than `mfa_at + 7 days`, so the row and the cookie agree with the resolver.
- **Phase order (T1).** The mfa and notice-mark erasure participants move from phase 4 to phase 2, because the erasure coverage check reads the migrated schema and the tables arrive with migration 0005.
- **`uvInitialized` is not stored.** User verification is required at registration, so every credential is UV-initialised. The checklist row L3-7.2-s24 says so.
- **Known states, not new scope:**
  - No code path disables an account yet. When one is added, it must also end the person's pending steps (the pending resolver already refuses a disabled account).
  - A local admin created before migration 0005 has no `mfa_state` and gets `mfa_grant_required` until break-glass (phase 5) can grant one. Bootstrap now writes the grant for new admins.

**Revert:** remove migration 0005 before it reaches any remote database, restore `allowAdmin` and the 403 refusal, and drop `modules/mfa`, `platform/http/pending.ts` and the port.

## D-095: The second-factor routes and their supporting patterns (T0.5b phase 3; T1 and T2, provisional until the T0.5b merge)

- **The API bundle cap moves to 200 KB gzip (T2, approved in the T0.5b plan).** The Worker bundle measured 160.7 KB after phase 3, which adds the verify and enrol services, WebAuthn registration and the TOTP code paths. The cap is the measurement plus 25% (200.9 KB), held at the plan's 200 KB ceiling. The measurement stays well within the Workers free-plan script limit. **Revert:** set `bundleGzipMaxBytes` back to 150000 in `budgets.json` once the bundle shrinks below it.
- **The code route is `POST /api/auth/mfa/code` (T1).** It accepts a recovery code or an enrolment code, because both turn a verify step into an enrolment step and share the throttle; the design's working name was recovery-specific. It answers 202 with a new enrolment step.
- **`mfa.recovery_used` records `{ kind, remaining }` (T2).** The design had `{ remaining }` only. `kind` (`recovery` or `enrolment`) tells an auditor whether the admin used their own code or a peer-issued one. It names no person and no code.
- **`platform/db/guard.ts` (T1, a new platform helper).** Guarded batches abort through a NOT NULL constraint on a subselected person (design R2); the helper recognises that abort, and a UNIQUE abort on a named column, from D1's exact error text, which a workerd test pins. Services never import it: the mfa repository's `commit` maps an abort to `'aborted'` or `'conflict'`.
- **The signed-in user shape is duplicated in the mfa model (T1).** D-062 lets a model import only its own module, so `MfaSignedInUser` repeats accounts' `CurrentUser`. A contract test asserts that the two OpenAPI components are identical, so neither can drift.
- **The per-IP login limiter covers every second-factor route (T1),** in addition to the per-person MFA throttle.
- **Passkey options with no confirmed passkey answer 401 `invalid_credentials` (T1, changes the P3 plan's 403).** Every other second-factor refusal on a verify step is that 401, so the answer is uniform across the verify routes. (The login 202 already lists the factors to a password holder, so this is for uniformity, not secrecy; whole-PR review.)
- **The WebAuthn request schemas accept the members `PublicKeyCredential.toJSON()` adds (T1, review finding).** `authenticatorAttachment`, an empty `clientExtensionResults` (no extension is requested), and in a registration `authenticatorData`, `publicKey` and `publicKeyAlgorithm` are accepted with size caps and never read: the key, its algorithm and the flags come from `attestationObject` only. Any other member is still refused.
- **Each challenge is spent before the body is decoded (T1, review finding),** so a malformed body or an `id`/`rawId` mismatch also uses it up.
- **A TOTP confirm that loses a parallel race reports progress instead of ending the step (T1, review finding):** if its UPDATE changed nothing but this step's TOTP is confirmed, the step is alive and the answer is the same as for a retry.
- **Open assumption, now a T0.8 blocker (T3, decided by the maintainer in the T0.5b report: option (a)):** `platform/db/guard.ts` recognises guard aborts by D1's error text, pinned in local workerd only. If remote D1 formats the text differently, a guard abort becomes a 500 (the batch still rolls back, so it fails closed). T0.5b merges after the local gate; the text must be confirmed on the remote staging database, from CI, before any deploy serves users (T0.8).

**Revert:** each item reverts on its own; the routes and patterns go with `modules/mfa`.

## D-096: Peer reset, the security notices, and the password-change race (T0.5b phase 4; provisional until the T0.5b merge)

- **The password-change race (T3, decided by the maintainer: fix it in T0.5b).** The P4 plan review found that `changePassword` deleted every session of the person, then inserted the new one guarded only by "account active". A peer reset or a recovery committing during the password hashing therefore left the changer with a fresh admin session carrying the old `mfa_at`. Now the new session is inserted first, only while the session that asked still exists (and the account is active); the password UPDATE holds only once that new session exists; every other session of the person is deleted unconditionally (when nothing was inserted, the session or the account is already gone, so ending them all is right). Tests: a session ended during the hashing, a recovery and a peer reset during it.
- **Peer reset, `POST /api/admin/mfa/reset {personId}` (as approved in D-091, design R1):** admin role, re-authentication within 5 minutes, ownership policy `mfa.peer-admin`.
  - One batch, with no read before it: the `mfa.reset_by_peer` audit entry first, whose subject is a subselect that yields the target only while it is an active admin other than the caller and the caller is still an active admin holding the session that asked (added by the P4 code review: of two admins resetting each other at once, the first to commit ends the other's sessions, so the second aborts instead of applying). Anything else aborts the batch and answers the same `404 not_found` (unknown, not an admin, disabled, the caller themself). Then every session, step, TOTP, passkey and code of the target goes, MFA becomes `recovering` (the row is created when absent), and one enrolment code is issued, valid 72 hours, shown once (`200 { enrolmentCode, expiresAt }`, `no-store`), never logged.
  - The accounts module exports the subselect (`activeAdminPeerSubject`, T2, following `insertSessionFrom`), so mfa never writes or hand-builds accounts SQL.
  - **The reset clears the MFA delay and keeps the alert window (T2).** After a reset no TOTP exists and the only usable code is 128-bit, so a delay protects nothing, and clearing it lets an admin escape an attacker-induced delay; `window_failures` and `alerted_at` survive, so the failure pattern still alerts.
  - **Two resets of one admin both apply, in turn (T1):** the later code replaces the earlier, and both entries are in the notices.
  - Amends D-094's known state: an admin with no `mfa_state` can now also be granted enrolment by a peer reset, not only by break-glass.
- **The security notices (design §3.8, plan B5 and S14), in the audit module's own `routes.ts` (T1):**
  - Each `AUDIT_ACTIONS` entry carries `notice`; the notice actions are `account.failure_pattern` and the five `mfa.*` actions so far (`mfa.break_glass` joins in phase 5). The response is typed per action from the registry, IDs only.
  - `GET /api/admin/notices`: the caller's unseen notices after their mark, oldest first, at most 50, with `more`; it writes nothing. An admin with no mark sees everything (hiding is the worse failure, T1).
  - `POST /api/admin/notices/seen {upToId}`: the mark moves to `min(upToId, the 50th unseen notice, the newest unseen notice)`, never backwards, and nothing is written when nothing is unseen.
  - The mark is created in the activation batch at the newest entry, before the activation's own `mfa.enrolled` entry, and a mark that exists is kept (re-enrolling after a recovery shows what happened meanwhile).
  - Both queries read `audit_log_action_id`, one range per action; a test pins the plan of the statements exactly as issued. SQLite then sorts the caller's unseen notices by ID (a temporary B-tree), so a read costs the unseen backlog, not the page (measured at the P4 code review, T1). At this scale (a few admins, a few notices a day) that is small; a per-action `UNION ALL` would bound it but D1 caps a compound SELECT at 5 terms. Follow-up if the volume grows: a cut-off per action, or a mark refresh.
  - A stored notice whose details no longer match its action's schema is served with its IDs and `details: null` (`UnreadableSecurityNotice`) and logs `audit.notice_unreadable {auditId}`, so one row never fails the whole page (P4 code review, T1).
- **Mechanical rules added (T1):** the source scan covers `apps/api/src` only: the maintenance commands under `scripts/` are outside it, as they are outside the phase scan, and are reviewed by hand. The source scan now enforces table ownership for writes (plan S6: `mfa_*` only in the mfa repository; `sessions`, `accounts` and `account_roles` only in the accounts repository; `audit_log` and `audit_notice_marks` only in the audit repository), and the phase scan checks an upsert's `DO UPDATE SET` clause too.
- **Test helpers:** the recording database counts a batch's statements only once it commits, so an aborted batch counts as no write (T2, re-tiered by the P4 code review: it changes what every budget test measures; revert by recording before the commit). The access matrix gains a `{peer}` placeholder (another admin), and a foreign case swaps `{other}` for `{missing}` in the body as well as the path.

**Revert:** each item reverts on its own. The password-change order must not revert without a replacement guard.

## D-097: MFA break-glass by maintenance command (T0.5b phase 5; provisional until the T0.5b merge)

The command approved in D-091 item 10 (design §1.7 and §3.7): `pnpm --filter @dar-alwaqar/api break-glass:mfa`, local database only, with the runbook `docs/operations/mfa-break-glass.md`. **Production has no break-glass until T0.8 decides the remote path.**

- **Prompts only (T1):** the login code (exactly 8 ASCII digits; surrounding spaces removed), then the stored name shown on the operator's terminal with any control, format, surrogate, private-use or unassigned character, line or paragraph separator, or space other than U+0020 escaped as `\u{…}` and a warning (residual: invisible letters and combining marks are shown as they are, since escaping them would break Arabic diacritics), then the typed confirmation `RESET <login code>` (exact match; only the line ending is removed). Nothing about the target or any secret is taken from argv.
- **Ten guarded statements in a prefix-safe order (T1; strengthens the design's single shared guard, same order):** the `mfa.break_glass` entry (actor NULL, details `{ origin: 'maintenance' }`) first; sessions and steps ended; the temporary password with the forced change; passkeys, TOTP and both kinds of code deleted; `mfa_state` set to `awaiting_first_enrolment`; sessions and steps ended again (for any opened meanwhile on a non-atomic run). Every later statement requires this run's audit entry (keyed by its request ID); the deletes and the phase require that the password is this run's hash; the phase also requires no factor left. Every statement is inert ten minutes after the run was built, statements 2–4 also stop once the account changed after the run was built (the admin chose a new password), and statements 2–10 stop once any factor or code was created after it (a re-enrolment, finished or staged, even before the forced password change: activation does not touch `accounts`), so a replayed file can neither undo a re-enrolment nor end the new sessions (P5 code review; whole-PR review). Wrangler's local `--file` applies one batch; the guards matter for the T0.8 remote path and for interleaved writes.
- **The phase write is an upsert that clears the delay and keeps the alert window (T2, flagged):** the design deleted the row and created it again; this follows D-096's peer-reset rule and still creates the row when absent (D-094). Revert: delete then insert.
- **The temporary password** uses bootstrap's generator and Argon2id module; only its hash is in the SQL file (mode 0600 on POSIX; on Windows the per-user temporary folder's permissions keep it private) in a fresh `mkdtemp` folder, deleted in `finally`. It is printed once, only after a read confirms this run's entry, the forced change, first enrolment, no factor, code, session or step left, and that the stored hash verifies against it. The confirming read selects by person ID, so no hash is on argv.
- **`scripts/lib/local-d1.ts` (T1):** the renderer, the password generator and the local runner, shared by bootstrap and break-glass. The runner always passes `--local` and removes `CLOUDFLARE_ENV` from the child environment, so no wrangler environment can redirect it.
- **D-084 amendment extended (T2, flagged):** `scripts/lib/break-glass.test.ts` may import the audit module's `model.ts`, as `bootstrap.test.ts` does, to validate the stored entry against the registered schema.
- **`mfa.break_glass` is a notice action;** D-087's list of audit writers outside the Worker now names both maintenance commands.
- **Tests:** each guard on its own (statement 1 skipped, statement 4 skipped, a stale file over an existing entry, a replay after re-enrolment), each one checked by removing it and seeing a test fail; every prefix from four starting states (active, recovering with an enrolment code, awaiting first enrolment with staged factors, no MFA state), each asserting that nothing changes without the entry, factors go only after the password, the old password never newly reaches enrolment, and enrolment opens only after the phase statement; guard no-ops; a re-applied and a stale file; a new run completing every partial one; sessions and steps opened mid-run; other admins untouched; rendering and prompts; the runner's arguments and environment; and one end-to-end run on a local wrangler database.

**Revert:** remove the command, the runbook and the action registration; the stored entries stay valid audit rows.

## D-098: Admin MFA and recovery as built (T0.5b; the T3 design approved in D-091, amends D-087)

The design approved with conditions in D-091, as implemented in phases 1 to 6 (details in D-094 to D-097 and D-099).

- **Factors.** An admin enrols a passkey (WebAuthn, user verification required, ES256 or RS256) **and** a TOTP authenticator (6 digits, 30 s, a window of one step either side) before MFA is active; activation requires both in one guarded batch. At sign-in either factor completes the step (D-091). Ten recovery codes of 128 bits each are issued at activation, shown once, stored as HMAC-SHA-256 under a keyring, single use.
- **The sign-in step.** A correct admin password opens a second-factor step (`__Host-mfa`, SameSite=Strict, 10 minutes to verify, 15 to enrol, at most 3 per person), never a session (D-094). The step's kind follows the MFA state: `active` offers the factors that exist; `recovering` accepts only a code; `awaiting_first_enrolment` opens enrolment only while the forced password change is still owed, and only the maintenance commands write that phase (design R5 S1); no MFA state at all is `403 mfa_grant_required`. A step nothing can complete is not opened (fail closed).
- **Throttle (TOTP and codes; passkeys are not throttled).** 3 free failures, then delays doubling from 1 minute to a 60-minute cap; the counters decay after 24 hours without a failure; `mfa.failure_pattern` is written once a day at 10 failures within 24 hours. Distinct from the password throttle of D-075 (5 free attempts, 15-minute cap). The throttle is not reset by a correct password or by opening a step.
- **Sessions.** Completing the step mints a new session carrying `mfa_at`; an admin session's absolute lifetime is `min(stored, mfa_at + 7 days)`, carried through every rotation, re-authentication and password change.
- **Recovery.** A recovery code opens enrolment in `recovering`; a peer reset (D-096) ends the target's sessions and factors and hands over one 72-hour enrolment code face to face; break-glass (D-097) is the account holder's local maintenance command.
- **Notices.** The notice actions (`account.failure_pattern`, `mfa.login_totp`, `mfa.enrolled`, `mfa.recovery_used`, `mfa.failure_pattern`, `mfa.reset_by_peer`, `mfa.break_glass`) are shown to every admin after their own mark (D-096).
- **Amends D-087.** The audit actions now include the `mfa.*` actions above. `mfa.login_totp` is the only _successful_ sign-in written to the audit log (by the maintainer's decision, D-091); the failure-pattern entries are the other sign-in outcomes recorded. Outside the Worker, the maintenance commands are the only writers (D-097).
- **Residual risks.**
  - _Accepted by the maintainer in D-091:_ synced passkeys (a passkey copied by its sync provider); TOTP's live-relay phishing.
  - _From the approved design, listed for acknowledgement in the batch report:_ a password holder guessing TOTP gets about 31 attempts on the first day (3 free, then delays of 1 to 32 minutes, then hourly) and about 24 a day after, at the throttle, roughly a 3% chance a year (3 codes accepted per attempt out of 10^6), and can keep TOTP and codes delayed (break-glass covers it); production has no break-glass until T0.8; the production RP ID waits for T0.8's domain, and a later domain change orphans passkeys (TOTP, codes and resets still work); the D1 guard text is confirmed only locally (D-095).
- **Key retirement (operations).** TOTP secrets are re-sealed under the current key only at a TOTP sign-in, and recovery and enrolment codes stay under the key they were issued with. So a key is removed from `MFA_TOTP_KEYS` or `MFA_RECOVERY_KEYS` only once `SELECT key_id, count(*)` on `mfa_totp`, and on the unused rows of `mfa_codes`, shows no row under it; otherwise a TOTP sign-in under the removed key fails (500, after the throttle charge) and the codes under it stop matching (fail closed). A runbook comes with T0.8's secrets work.
- **Revert:** none as a whole; each part reverts through its own entry.

## D-099: Our own WebAuthn verifier (T0.5b; the D-091 condition)

- `platform/webauthn`: a strict CBOR decoder (16 KB, depth 8, 256 items; no indefinite lengths, tags, floats or duplicate keys; a whole-buffer and a prefix mode), COSE key import (EC2 P-256 with 32-byte coordinates; RSA 2048 to 4096 bits with e = 65537), the authenticatorData parser, the client-data checks, strict DER for ES256 signatures, and `verifyRegistration` and `verifyAssertion` returning typed results. ES256 and RS256 only, on WebCrypto, with no dependency.
- **Checklist.** `docs/security/webauthn-checklist.md` maps every Relying Party step of WebAuthn Level 3 §7.1 (29) and §7.2 (25) to its code and a named test, or a reason it is skipped. `checklist.node.test.ts` enforces it: each marker in exactly one file, a test _name_ for each step, no unknown marker, no deferred row. **Caller duties (T1, pattern):** a step split between the verifier and its caller carries `webauthn:<step>` at the verifier and `webauthn:<step>:caller` at the caller (today L3-7.1-s8, L3-7.2-s6 and L3-7.2-s11, all in the mfa repository).
- **Fuzz and property tests** for every parser: mutations of valid inputs end in a typed `WebAuthnError`, never another exception, never acceptance.
- **Real-browser vectors (B1 merge gate).** Captured by the maintainer with `capture:webauthn`; the T0.5b merge waits until `apple-icloud`, `google-gpm-android` and `windows-hello-rs256` exist and verify, with negative mutations of their real bytes. The test (`scripts/lib/webauthn-vectors.test.ts`, beside the capture tool) never executes a vector file: it reads it as text, parses it, and requires it to be byte for byte what `renderVector` writes for those values (T1; D-062 rejects non-literal dynamic imports).
- **CPU (measured in Node V8, as D-082; the machine was under unrelated load, so maxima are high):** verifyRegistration ES256 p50 0.6 ms, RS256-2048 0.3 ms; verifyAssertion ES256 0.8 ms, RS256-2048 0.7 ms; RSA-4096 import and verify 0.6 ms; a cap-sized CBOR input 0.02 to 0.05 ms; TOTP verification (three steps) 0.3 ms; every maximum under 10 ms, every cold first call under 4 ms. Well inside `cpu_ms = 80`.
- **Bundle:** 163.0 KB gzip after T0.5b; D-078's measured + 25% is 203.75 KB, held at the 200 KB ceiling, so the cap stays 200 KB.
- **Revert:** replacing the verifier with a library needs a new entry (D-091 chose our own).

## D-100: The web app's structure and toolchain (T0.7; T2, recorded before first use, final with the T0.7 merge, D-102) (amended by D-117 and D-118)

D-062 left `apps/web` to the import rules until T0.7 recorded its structure. This is that record, and `pnpm architecture` enforces it (`scripts/lib/architecture-web.ts`).

- **Places under `apps/web/src`:**
  - `main.tsx`, the entry: mounts the app and registers the service worker;
  - `app/`: the router table, the session gate and the root;
  - `platform/<area>/`: cross-cutting code with no screens (`api`, `i18n`, `router`, `pwa`);
  - `ui/`: design-system components and the design tokens;
  - `features/<name>/`: one folder per screen area (`auth`, `shell`, …);
  - `roles/<role>/`: one folder per role (`admin`, `teacher`, `parent`, `student`), loaded only for that role;
  - `sw/`: the service worker, with its own TypeScript program (the WebWorker library);
  - `testing/`: test-only helpers.

  Tests (`*.test.ts`, `*.test.tsx`) sit next to their code; `*.node.test.ts` run in Node.
- **Amends D-062:** besides `.ts`/`.tsx`, only stylesheets in `ui/` (`ui/*.css`) and the app font with its licence (`ui/fonts/*.woff2`, `ui/fonts/OFL.txt`, D-101 item 2) may sit under `apps/web/src`. The font is referenced from CSS, so Vite hashes its name and it is cached as immutable.
- **Import rules (allowlist):**

  | From           | May import                                                                                                      |
  | -------------- | --------------------------------------------------------------------------------------------------------------- |
  | `main.tsx`     | `app`, `ui`, `platform/pwa`                                                                                     |
  | `app`          | `app`, `features`, `ui`, `platform`; a role only through a literal lazy `import()` of `roles/<role>/layout.tsx` |
  | `features/<f>` | its own feature, `features/shell`, `ui`, `platform`                                                             |
  | `roles/<r>`    | its own role, `features/shell`, `ui`, `platform`; never another role                                            |
  | `ui`           | `ui`, `platform/i18n`                                                                                           |
  | `platform/*`   | `platform` only                                                                                                 |
  | `sw`           | `sw` and `platform/pwa/constants.ts` only, and no package                                                       |
  | `testing`      | anything under `src`                                                                                            |
  - Only `platform/api` imports `@dar-alwaqar/api-client`.
  - Only `ui` imports `@base-ui/react` and `lucide-react`.
  - Nothing imports `testing/`, the entry or a test file, except tests.
- **The import scanner reads JSX** in `.tsx` files: tags, attribute strings and text are skipped; every `{ … }` is code, so an import there is still found. Type parameters (`<T,>`, `<T extends …>`, `<T>(`) are read as code, not JSX. Closing tags must match their opening name, and skipped text may never contain `import`, `export` or `require`; anything else it cannot follow fails closed. `import.meta.glob` is refused, and in web runtime code `new URL('<path>', import.meta.url)` is checked like an import (P1 review).
- **Four TypeScript projects for the web app:** `tsconfig.json` (browser code), `tsconfig.node.json` (build scripts, Node tests, `vite.config.ts` and `vite.sw.config.ts`), `tsconfig.sw.json` (the service worker) and `tsconfig.e2e.json` (the end-to-end tests, below). The node project sets `moduleDetection: "auto"` only so the ambient `scripts/subset-font-module.d.ts` declaration stays global.
- **Web devDependencies are for tests only:** runtime web code may import only `dependencies`; tests and `testing/` may also use devDependencies and the root's. Web tests are placed like their code, and `platform/pwa/constants.ts`, the one file the service worker may import, imports nothing.
- **Source rules** (`scripts/check-web-source.ts`, part of `pnpm hygiene`):
  - no emoji in the UI (the D-091 condition);
  - no physical left/right utilities or CSS properties, so RTL stays native.
- **Dependencies** (each pinned and at least 7 days old; none has an install script):
  - runtime: `react` and `react-dom` 19.3.1, `@base-ui/react` (D-022), and `lucide-react` (ISC), the one icon set (the D-091 icon choice). TanStack Query joins with the first screen that loads data: no T0.7 screen does, and on the role path it would cost about 10 KB for nothing (T1);
  - build: `vite`, `@vitejs/plugin-react`, `tailwindcss` 4 with `@tailwindcss/vite`, and `subset-font` (the font subset script);
  - test: `@testing-library/react`, `@testing-library/user-event`, `@testing-library/dom`, `happy-dom` (at the root too, beside Vitest), `@playwright/test`, and `axe-core` (MPL-2.0, test-only).

  Two packages are MPL-2.0 and used only at build or test time: `axe-core`, and `lightningcss` (via Tailwind). Every other licence is permissive.
- **Not taken:**
  - TanStack Router (see D-101);
  - the shadcn CLI, `class-variance-authority` and `tailwind-merge`: variants are plain typed maps;
  - a form library and an i18n library;
  - Workbox: a hand-written service worker is small and auditable.
- **Tokens:**
  - `ui/tokens.css` holds the colours, type scale and motion of the approved design. `ui/tokens.node.test.ts` checks every text pair at 4.5:1 and every UI pair at 3:1.
  - Reduced motion sets the duration tokens to 0, so no `!important` is needed.
  - Biome parses Tailwind's directives (`css.parser.tailwindDirectives`).
- **Coverage:**
  - The web thresholds are the API's: 90% for lines, functions and statements, 85% for branches (D-048).
  - `main.tsx` and the service-worker listener shim `sw/sw.ts` are excluded and covered end to end; every decision of the worker is in `sw/routing.ts`, which is covered.
- **Strings:**
  - `platform/i18n/strings.ts` is the one catalogue.
  - `ProblemCode` and `PasswordIssueCode` from `@dar-alwaqar/shared` map to strings through exhaustive switches.
  - A code from the wire is narrowed first; an unknown one (a newer server) gets the generic message.
  - Strings that the approved design does not contain are marked "provisional" in the catalogue and listed in the batch report for approval.

- **The service worker** (T0.7 plan P3.3, R6, S12, S13):
  - **Build:** a second Vite configuration, `vite.sw.config.ts`, runs after the app's build in the web `build` script. It writes only `dist/sw.js`, as one self-contained file at a stable name, and leaves the app's files and the Vite manifest alone. It reads that manifest for the precache list (`scripts/lib/precache.ts`). The list holds `/` and the entry's static closure, never a dynamic import, so no role chunk is in it. Of the fonts, only the preloaded 400 weight is in it; the 600 weight loads on first use (V8). The version is a hash of that list, of `index.html` and of the worker's own source, so `sw.js` and its cache names change whenever a deploy changes the app or the caching rules.
  - **Types:** a third TypeScript project, `tsconfig.sw.json` (the WebWorker library), covers `sw/` and `platform/pwa/constants.ts`.
  - **Rules:**
    - The worker never answers the API, another origin or anything but GET.
    - Navigations go to the network first, through navigation preload, so a sleeping worker adds no delay. The cached shell answers only when the network fails, and the app then shows its error screen (no offline mode).
    - Hashed files are served cache-first. A file fetched on first use bypasses the HTTP cache (`no-store`) and is kept in a per-version runtime cache, so that cache holds the only copy.
    - Only a 200 `basic` response that is not HTML and was not redirected is stored. Under `wrangler dev`, a missing `/assets/*` file is answered by the not-found fallback with `200 text/html` and the one-year `immutable` header, whatever the request's fetch mode (measured with `Sec-Fetch-Mode` navigate, cors and no-cors). This rule keeps such a page from ever being cached as a script, and because misses bypass the HTTP cache, a page under the worker never reads one back. A page the worker does not yet control (a first visit) could still keep that answer in the HTTP cache; D-101 item 9 records how the client recovers. Deployed behaviour is a T0.8 staging blocker.
    - Install checks every shell file before storing any.
    - A new version waits. It takes over only on the app's own message from its own origin (`shouldSkipWaiting`, tested). The app shows «يتوفّر تحديث» and lets the new version take over at the next in-app navigation, then reloads. Only a change the page asked for reloads it.
    - Sign-out deletes the runtime caches (role code) before the page is replaced, with a one-second limit. A session that ends by expiry leaves them; they hold public code and no personal data. Role files the browser loaded before the worker took control can remain in the HTTP cache.
  - **Trusted Types:** `platform/pwa/register.ts` creates the one `dar-sw` policy once per page. The policy accepts only the literal `/sw.js`. Without Trusted Types, the plain address is used.
  - **Verified** in headless Chrome under the CSP:
    - the worker installs, precaches exactly the shell, and takes control after a reload;
    - offline, a navigation gets the shell;
    - `/api` is never cached;
    - no policy or CSP violation was reported.

    The Claude app's browser pane refuses service-worker scripts ("An unknown error occurred when fetching the script"), a limit of that embedded browser that Chrome does not show. The pane did confirm that Trusted Types refuse a plain-string registration and any other policy name.
  - **R6 verified (P4 end-to-end tests, `e2e/csp.spec.ts`):** in Chrome under the served CSP, with nothing injected into the page, signing in as each non-admin role, the lazy load of that role's code (dynamic `import()` and module preload), the sheets, a role switch and the worker's registration report no CSP or Trusted Types violation. The admin layout cannot be signed into until T0.7b; its code uses the same lazy-load path.
- **End-to-end tests** (T0.7 plan P4.2): `pnpm e2e` (`apps/web/scripts/e2e.ts`) runs Playwright from `apps/web/e2e/` against the built app and the real API, as described in CLAUDE.md. `e2e/` has its own TypeScript project, `tsconfig.e2e.json`: the tests run in Node and the callbacks they pass to the page run in the browser, so it has both the Node and the DOM types, which the build scripts' project keeps out.
  - **What they cover** (53 tests):
    - **Headers and the CSP:** `headers.spec.ts` and `csp.spec.ts`, which prove R6.
    - **Chunk recovery:** `recovery.spec.ts`, which proves D-101 item 9.
    - **Accessibility:** `a11y.spec.ts`. On every reachable screen, at 360, 390, 768 and 1280 px wide:
      - axe at WCAG 2.2 AA;
      - every visible control at least 44×44, where the dialog's hidden, `aria-hidden` focus guards are the only exclusion;
      - no sideways scroll at 320 px;
      - a keyboard-only pass.
    - **The session and install flows:** `flows.spec.ts`. It covers R9, S8 (a second tab), S9, V7, V8 and V10, and D-101 items 8 and 10.
    - **Back and the back/forward cache:** `bfcache.spec.ts`. Playwright turns that cache off, so this file turns it back on. Chrome then refuses to keep the app's pages, because their HTML is `no-store`, and the test asserts that reason. While Chrome refuses such pages, back loads a fresh page, which checks the session. If Chrome starts keeping `no-store` pages, this test fails, which is the safe direction. The second defence, a reload on `pageshow` with `persisted`, is covered by unit tests, since Chrome cannot be made to take that path.
    - **Performance evidence:** `perf.spec.ts` measures LCP and CLS on Lighthouse's slow-4G profile, recorded and not gated. The gates are the bundle budgets; field data comes with T0.8.
  - **The two kinds of browser context:**
    - axe is injected, so the accessibility tests run with the CSP bypassed;
    - every other test runs under the served policy.
  - **wrangler dev restarts** whenever a served file changes. The runner therefore writes the server's output to the run's folder (`server.log`), and a test that rewrites a built file waits for the restart to finish (`e2e/support/server.ts`).
  - **The run's own safeguards:**
    - The child processes never get a Cloudflare account, token or environment setting (`localEnv`), since wrangler reads `CLOUDFLARE_ENV` like `--env`.
    - An interrupted run still stops the server and deletes the folder.
    - The run fails if the server's output holds the throttle key or a synthetic password. Only the count is printed, never the value.

**Revert:** each item reverts on its own. The structure rules go with `architecture-web.ts`.

## D-101: The maintainer's answers on T0.7 (T3, decided by the maintainer on 2026-12-10) (amended by D-116)

All the recommendations in the T0.7 report were approved.

1. **No TanStack Router; a small in-house router (amends the ARCHITECTURE stack table).**
   - **Measured** with Vite 8, production build, gzip:
     - React 19.3 alone: 68.6 KB;
     - TanStack Router: +26.3 KB;
     - TanStack Query: +10.3 KB;
     - a Base UI Dialog: +20.6 KB;
     - Toast: +7.9 KB;
     - all of them on the first load: 127.2 KB, against D-064's 100 KB.
   - **The choice:** keep React and drop the router library for a small, fully tested router in `platform/router`, with literal lazy imports of each role's layout.
     - Query is added with the first screen that loads data, in that screen's lazy chunk.
     - Heavy Base UI parts (the sheets) load on first open.
   - **Rejected:**
     - Preact with compat (68 KB with every library), because of the compatibility risk with Base UI;
     - raising the cap.
2. **Font: IBM Plex Sans Arabic 1.1.0 was downloaded.** The file is `ibm-plex-sans-arabic.zip`, 3,898,251 bytes, SHA-256 `f03915581aea37d82792c188b08064023a73494d679b8e19f85f5971db714013`, from the official release.
   - Subset (`apps/web/scripts/subset-font.ts`) to standard Arabic, Western digits and the punctuation the copy uses: 27.4 KB (400) and 29.1 KB (600), within the approved ~30 KB per weight.
   - The OFL makes a subset a Modified Version, so the Reserved Font Name "Plex" must not be used for it (OFL-FAQ 2.6, 3.1, 5.3). The subset is renamed "Waqar Arabic", in the font's name table and in CSS.
   - **Name fields (maintainer, option (a)):** the subset drops the designer and other individual-name fields, which the OFL does not require and the repository may not hold (D-036). It keeps IBM's copyright notice, which names no individual, and the full OFL text is committed beside the files. A test fails if the licence file is missing or "Plex" appears in the subset's names.
3. **The admin MFA screens move to a new ticket, T0.7b,** with its own design for approval. The client-drawn TOTP QR code and the real-browser vectors through Chromium's virtual authenticator that the T0.5b design assigned to T0.7 move with them; they are moved, not dropped. Until T0.7b, the admin step shows a neutral holding screen.
   - **Consequence:** once T0.5b merges, no admin can sign in to the web app until T0.7b, so T0.7b comes before Phase 1.
4. **Installability is proven by automated checks in T0.7.** The install on real Android and iOS phones and the manual TalkBack and VoiceOver pass move to staging, as T0.8 acceptance items. This changes ROADMAP's T0.7 acceptance.
5. **Browser error reporting is deferred to T0.8** (ARCHITECTURE §Operations). Until then nothing leaves the browser; the error screen shows the request ID.
6. **Provisional copy** (strings outside the approved design, such as the admin holding screen, the logout-failure message, and the messages for some problem codes) ships marked provisional and is shown in the batch report for approval.
7. **The forced-change screen keeps its quiet sign-out link** (an addition to design §5.2 that V6 already listed; approved by the maintainer on 2026-12-10). A failed sign-out there shows its error on that screen.
8. **The login screen's collapsed install card also shows in an app's built-in browser** (WhatsApp and similar; an addition to design V7, which named iOS only; the maintainer delegated the choice on 2026-12-11). Such a browser keeps its own cookies and cannot install the app, so a sign-in there is lost once the person moves to Safari or Chrome; the card asks them to move before signing in. It costs nothing in size, since the card is already in the first load. Detection limit: an iOS in-app browser built on SFSafariViewController reports Safari's user agent, so it gets the iOS steps.
9. **A missing `/assets/*` file keeps the static answer; the Worker does not take those requests** (the maintainer delegated the choice on 2026-12-11). Under `wrangler dev` such a request gets the not-found fallback, `200 text/html` with the one-year `immutable` header, in every fetch mode (D-100). Routing `/assets/*` through the Worker to answer 404 was rejected: it adds a Worker invocation, its latency and its billing to every file of every first visit. The remaining risk is closed in the client instead: the service worker never stores HTML for an asset and fetches misses with `no-store`, and a chunk that fails on a page the worker does not yet control gets the one reload (S7), after which the worker controls the page and fetches past the HTTP cache. The end-to-end tests prove that path; the deployed answer is a T0.8 staging check.
10. **Approved by the maintainer on 2026-12-11 (D-102; proposed as T2, raised to the maintainer as a behaviour change): a new version takes over before the next in-app navigation changes the address, and that navigation loads its page as a new document.** V8 is unchanged in what the user sees: the notice, then the new version at the next in-app navigation.
    - **Found by the end-to-end test.** About one handover in ten stalled in Chrome. The page asked the waiting worker to take over and then changed the address. The address change made Chrome fetch the page icon again, and that fetch woke the old worker in the middle of the handover. The new worker then stayed waiting until the old one stopped; stopping the old worker by hand let it activate at once. The old flow then reloaded the page whenever the handover finally happened, which could be in the middle of use.
    - **Now:** a link or a redirect asks first, before the address changes (`updatingHistory` in `app/bootstrap.ts`), so nothing loads while the old worker hands over. Once the new version controls the page, the target loads as a new document.
      - **Back and forward:** they have already changed the address, so the page reloads in place.
      - **Time limit:** if the handover takes longer than 3 seconds, the target loads anyway under the old version, which stays waiting.
      - **No reload outside a navigation:** a takeover that comes late, or from another tab, never reloads the page. It is applied at the next in-app navigation, which also ends the notice another tab's update used to leave up for good.
        - **One exception:** S7's single chunk recovery. Such a page runs the old code under the new worker, which has deleted the old caches. A lazy load that is not a navigation, such as a sheet, can then fail and get that one reload.
      - **A redirect stays a redirect:** it replaces the current history entry, so back never returns to the page that redirected.
      - **Same page:** a change of the fragment alone stays in the document.
      - **Only the app's own paths:** a target outside the app is never taken over.
    - **Evidence:** the update flow passed 50 runs in a row, against about one failure in ten before.

**Revert:** item 1 re-adds the router library when the budget allows. Item 10 reverts by restoring the reload on `controllerchange` in `platform/pwa/register.ts` and the subscription to the router in `app/bootstrap.ts`. Item 9 reverts by adding `/assets/*` to `run_worker_first` with a 404 for a missing file. The rest revert with their tickets.

## D-102: The maintainer's answers on the T0.7 batch report (T3, decided by the maintainer on 2026-12-11)

All three recommendations in the report were approved.

1. **The provisional copy is approved as written.** This covers every string that was marked provisional in `platform/i18n/strings.ts`:
   - the password-change labels and checklist states;
   - the shell's labels, the sign-out failure message and the empty states;
   - the install button and its steps;
   - the problem-code messages.

   The markers are removed.
2. **Two differences from the mockup are accepted:**
   - a role switch shows a busy button in the sheet, and the skeleton comes after the reload;
   - the role labels use the neutral form (الإدارة، التدريس، ولي الأمر، الطالب).
3. **D-101 item 10, the update handover, is kept.** It is no longer provisional.

D-100 becomes final with the T0.7 merge.

**Revert:** item 1 changes the strings in `strings.ts`. Item 2 follows a new design approval. Item 3 reverts as D-101 item 10 describes.

## D-103: The admin MFA screens (T0.7b; T2 unless marked, recorded with the T0.7b merge) (amended by D-121)

T0.7b builds the web screens for the admin second step on the T0.5b routes, under the design the maintainer approved on 2026-12-12 (the design and its wording, one small QR library, the admin list, and the merge once green and reviewed). These are its plan decisions and what the build changed.

- **P-1, admin-only code under `roles/admin/`:** `pnpm architecture` fails when a web module is reachable only from one role's folder and lives elsewhere. It follows the source import graph, static and dynamic imports included, and **type-only edges too**, which is stricter than the plan. The second-factor step is a second literal lazy entry, `roles/admin/sign-in/entry.tsx`, which only `app/` may import (amends D-100, which allowed only `layout.tsx`). The budget isolation check is folder-based, so it now covers every admin module.
- **P-2:** `roles/<r>` may also import `features/auth`, to reuse the T0.7 request flow and form messages (amends D-100's table).
- **P-3, the QR library:** `lean-qr` 2.7.4 (MIT, no dependencies, no install script), measured smaller than `uqr` in the sign-in chunk. Its module matrix is drawn as one SVG `<path>` through React: no markup string, no `data:` URL, so the CSP and Trusted Types are untouched. `budgets.json` places it: the module map now also records each chunk's packages (`npm:<name>`), and the budget check fails if `lean-qr` is anywhere but the sign-in chunk.
- **P-4, Permissions-Policy:** `publickey-credentials-create=(self)` and `publickey-credentials-get=(self)`, moved from P4 into P2 because the first end-to-end ceremony needed it. API responses still deny every feature.
- **P-5, the e2e seed:** granted admins get the MFA grant through the bootstrap's own statement. The seed refuses any other `mfa_state` insert. There are three: `mfaA` and `mfaB` for the MFA flows, and `mfaC` for the CSP run, which runs before them.
- **P-6, the admin list:** `GET /api/admin/admins`, as planned (P1).
- **The design's questions:**
  - **Q1:** a code throttle disables only the app code and the recovery code, never the passkey. One countdown is shared by the verify and code screens (P2 review).
  - **Q2:** recovery codes are lost if the tab closes before «متابعة». A `beforeunload` prompt guards them; re-issuing them would need a new route.
  - **Q3:** notices are marked seen only by «تعليم الكل كمقروء», never on opening.
- **The step's safety (T1, P2 review):**
  - **Settled steps:** the app ignores step events once the step is no longer the current one. A sign-in that the server accepted after «إلغاء» is ended with a logout, but only while the app is still signed out.
  - **Ceremonies:** passkey ceremonies take an `AbortSignal` and are aborted when their screen goes away.
  - **The "already registered here" answer** (`InvalidStateError`) is believed once, and only while the app is still owed. Refuted, it is an error, so it can never stage the app secret again.
  - **«إلغاء» uses the plain logout,** which is public and always answers 204. The store moves to signed-out before the request is sent, and the order is tested.
- **The web pieces:**
  - **The API instance:** `RoleLayoutProps` gains `api`, the app's one API instance with the session signal wired.
  - **Shell slots (T1):** the shell takes two optional slots, the bell's page content with its dot, and content per page by path. The shell holds no role's code.
  - **A back-gesture guard:** `platform/router` gains `holdBack`, a new pattern. It adds one same-path history entry, re-arms it on back, and is idempotent, so StrictMode never stacks guards. It holds the one-time enrolment code's sheet.
  - **Small additions (T1):** `Sheet` gains `dismissible={false}`, and `Button` gains a `danger` variant (white on danger is 6.93:1).
  - **The step indicator:** the current step's number is ink on the surface, inside an accent ring. White on accent was 3.79:1, below the 4.5:1 text minimum.
- **From the P3 review (T1):**
  - **Focus:**
    - A sheet without a close button focuses its title on arrival, never its only action, so one stray Enter cannot discard the one-time code.
    - The password step takes focus when it appears.
    - The empty notices page is a status, so marking everything seen is announced.
  - **The bell's dot** is the link's description (`aria-describedby`), because `aria-label` hides the link's contents.
  - **After a successful re-authentication,** the sheet goes back to the confirmation, so a failed reset is retried without sending the password again.
  - **Names inside sentences** are isolated with U+2068 and U+2069 (`isolate()` in `platform/i18n/format.ts`), which is what `<bdi>` does, so only the name is isolated, not the whole sentence.
  - **A busy or disabled danger button** turns `ink-muted`, a tested 4.5:1 pair. Its 70% opacity fell to about 3.4:1.
  - **The enrolment code** is 15 px, so its 30 characters stay on one line at 320 px.
- **The 44×44 audit (D-063, T1):** a checkbox or radio is measured by the label that contains it and controls it (`label.control`), because a tap anywhere on that label toggles it. The recovery codes' checkbox is a real `<input>` (design §6) inside a full-row label at least 44 px high.
- **From the whole-PR review (T1):**
  - **No passkeys, no code:** a browser without passkeys is not offered a recovery or enrolment code. A code is spent on use, a recovery code also ends both factors, and the enrolment it opens needs a passkey, so the admin would be locked out until another peer reset. The code screen shows the enrolment's "this browser cannot" message instead.
  - **The admin list is read lazily,** once, when the notices or the settings page first opens. Every other admin screen keeps one read for its own data, plus the notices for the bell.
  - **The empty notices** render inside a status region that stays mounted, so marking everything seen is announced.
  - **Accepted, not changed:**
    - Copied secrets (the app key, the recovery codes) stay on the clipboard, as the design accepts; the operating system may keep them in its clipboard history.
    - A factor accepted after «إلغاء», when a new login's step has already begun, leaves the old session cookie until that step ends. Signing it out would also end the new step. Changing this is a session decision, so it is a follow-up.
- **The gitleaks rule tests get 30 s (T1, approved by the maintainer):** each runs the real binary, and under the fully parallel `pnpm check` two of them passed the default 5 s limit on two runs in a row. The limit is set in `scripts/lib/gitleaks.test.ts` only, like the API tooling tests' 60 s. Revert: remove the `timeout` option.
- **The Worker startup test waits for the refusal's log line (T1, approved by the maintainer):** under the fully parallel `pnpm check` the line could arrive after the test had read its output. `apps/api/src/index.node.test.ts` now waits up to 10 s for it; the assertions are unchanged. Revert: read the output at once again.
- **TanStack Query stays deferred (provisional, T2; it joined with D-118):** these screens make two small reads and one mutation, with no shared cache. It would add about 10 KB to the admin first load for nothing they use. It joins with the first T1 data screen.
- **Deviations from the plan or design:**
  - **Credential JSON:** the client builds it member by member instead of calling `toJSON()`. The server's schemas are strict, and key-set tests guard both option sets.
  - **The e2e TOTP helper** never sends the previous step (`max(now, last + 1)`), so a code picked late in its period cannot miss the server's window (P2 review).
  - **Plan flow 8:** the new screens are audited with axe and the 44×44 rule at 360 and 1280 px inline in `mfa.spec.ts`, not in `a11y.spec.ts`, which runs before any admin has enrolled.
  - **Plan flow 9** is the existing S9 test in `flows.spec.ts`. It now also proves that the sign-in and reset-sheet chunks are among the admin files it forbids.
- **Strings:**
  - The Latin-text check exempts the product names that the approved wording uses (Edge, Google Authenticator, Microsoft Authenticator, QR).
  - Six strings that the design does not contain shipped marked "Provisional (T0.7b)". The maintainer approved them as written (answers below).
- **Budgets:**
  - The entry grew from 84.2 KB to 88.6 KB gzip (cap 100 KB), because all strings live in the one catalogue.
  - The admin first load is 96.2 KB (cap 150 KB). The sign-in chunk is 11.0 KB, and the reset sheet 1.5 KB.
  - `budgets.json` gains `paths`: the "admin sign-in" path, which is the entry plus the sign-in chunk's closure, held to the admin cap.
- **The WebAuthn checklist:** rows L3-7.1-s2 and L3-7.2-s2 are done in `apps/web/src/roles/admin/sign-in/webauthn/ceremony.ts`. `checklist.node.test.ts` now reads the web sources too.

**Revert:**

- P-1 to P-4 each revert with their rule, header or library.
- `holdBack`, the shell slots and `RoleLayoutProps.api` revert with the screens that use them.
- TanStack Query is adopted when the first data screen needs it.

**The maintainer's answers to the batch report (2026-12-14):**

1. **The six provisional strings are approved as written:** `shell.newNotifications`, `mfa.confirming`, `mfa.stepsLabel`, `mfa.codesCopied`, `mfa.copyCodesFailed` and `mfa.codesFileTitle`. Their markers are removed.
2. **The late-factor race is accepted as it is (T3).** A factor accepted after «إلغاء», when a new login on the same device has already reached its second step, leaves the old session cookie until that step ends: «إلغاء» or completing the step replaces or clears it. Signing it out instead would also end the new login. Revisit if sessions change.
3. **No invisible formatting characters in source.** Bidirectional controls, direction marks, zero-width characters and line separators (every Unicode format or separator character) are written as `\u` escapes in the tests that need them, so a diff shows them (CVE-2021-42574). This covers the two T0.5b tooling tests named in the batch report, plus two web files found by the same scan.
4. **The `account_roles(role)` index is deferred to T1.3 (Accounts), the first people-management ticket.** The table's key is `(person_id, role)`, so the admin-list query scans it (pinned in `apps/api/src/modules/accounts/admins.test.ts`). At one center it holds a few hundred rows, so the scan costs nothing measurable today. T1.3 adds the index in a migration, with a test that the query uses it, when lookups by role become frequent.

## D-104: The T0.8 batch plan and the maintainer's answers (T3, approved by the maintainer on 2026-12-14; amends D-066 and D-092) (amended by D-116)

The maintainer approved the Batch 2 plan (v3, after three independent Opus reviews) and every recommended answer. The plan's items marked "approved by this plan" are approved as written below; items that "return" come back as designs in their ticket's plan. Each new place or pattern still gets its own entry before first use (D-062).

**Split and order (T1, answer 20):** T0.8 becomes six tickets, each its own pull request, in this order:

- **T0.8a** the deploy pipeline and its guards;
- **T0.8b** staging bring-up, the remote operator commands, and the checks that need the real platform;
- **T0.8c** backups, the importer and the restore drills;
- **T0.8d** erasure re-apply after a restore, throttle cleanup, and the MFA key runbook;
- **T0.8e** observability: browser errors, field Web Vitals, the audit digest;
- **T0.8f** production go-live.

**The answers:**

1. **Domain:** a `.com` (or similar) bought through Cloudflare Registrar, about $10 to $15 a year, registered to the center. The name is chosen before T0.8f. Passkeys bind to `app.<domain>` for good.
2. **"The app runs in production" before the gate:** production is deployed and proven by a synthetic admin. It stays, unused, until the data-protection gate closes, then is erased by T0.8d's path. Its audit rows stay and name no one. No real person is created before the gate (D-067).
3. **Staging deploys** run automatically after green CI on `main`. The controls are: separate build and deploy jobs (the deploy job runs only a pinned wrangler on the built artifact), the maintainer-merge-only paths (answer 18), and environments without admin bypass. **Residual, accepted:** a wrangler update runs next to the staging token, which is account-wide (D-092); the 7-day release age (D-024) and the lockfile rules (D-054) are the controls.
4. **Staging access for CI:** an Access service token, stored only in a `staging-smoke` GitHub Environment that holds no Cloudflare token, with a 1-year expiry (or the Access maximum, if lower) and a reminder. If the account's `workers.dev` subdomain identifies anyone, the holder renames it before the first deploy.
5. **Worker secrets:** the holder runs a generator that pipes each secret straight into `gh secret set --env <env>` (never the clipboard) and keeps a copy in their password manager. Staging and production values are always distinct, and the generator refuses to reuse one. Deploys supply them with `--secrets-file`.
6. **Deploy tokens** expire after 90 days, with a reminder to rotate.
7. **Browser errors and field Web Vitals** go to two endpoints of our own: no third party, nothing new for the gate, no CSP change. The error counter and its alert return as a design in the T0.8e plan.
8. **Uptime:** UptimeRobot's free plan checks production's `/api/health` and alerts the holder by email. It sees only that URL.
9. **Export retention (provisional until the gate):** a 35-day bucket lock and deletion at 40 days. Time Travel covers 30 days.
10. **Remote operator commands** (first-admin bootstrap, break-glass, the importer, T0.8d's operator erasure) run on the holder's computer, with a D1-only token created for that run and revoked straight after, and the environment name typed to confirm. These commands take personal data, which must not reach the inputs or logs of a public repository (D-043). **Amends D-092 items 2 and 4**, ARCHITECTURE §Operations and `docs/operations/cloudflare-account.md`: this is the only exception to "no production token on a developer machine", it is limited to these commands, and each run is logged in the operations log. Deploys, migrations and data fixes stay in CI. **Residual, accepted:** for that run, the token can write any database in the account.
11. **If the backup export breaks the bundle or CPU budget,** the scheduled jobs move to a second Worker, `dar-alwaqar-jobs-<env>`, with its own `cpu_ms` and bundle, bound only to D1 and the backups bucket, with D-093's no-sharing rules. Its structure gets its own entry before first use, and its config is maintainer-merge-only.
12. **The breached-password list** may be downloaded in T0.8b, at the commit approved in D-091, verified against the pinned SHA-256.
13. **The `age` tool:** a portable binary in `C:\dev\tools\age\<version>\`, checksum-verified, with no PATH or system change.
14. **Restore drills (staging only, once each, in T0.8c):** an in-place Time Travel restore of the staging database, and an export restore into a new `eu` database that the holder creates and that is deleted after the drill.
15. **GitHub Environments:** created with `gh api`: `staging` and `production`, `main` only, the maintainer as production's required reviewer, `can_admins_bypass: false`, and `staging-smoke` for the smoke suite. Nothing else changes.
16. **HSTS preload is deferred** until after the pilot.
17. **The incident runbook** ships in T0.8f with its deadlines marked "awaiting counsel". Counsel's confirmation moves to the data-protection gate. Only confirmed deadlines are committed, never counsel's advice text.
18. **Maintainer-merge-only paths (amends D-066's self-merge, T2):** changes to `.github/workflows/**`, `scripts/deploy/**`, `tools/deploy/**`, `apps/api/wrangler.jsonc`, `apps/api/data-fixes/**` (and the jobs Worker's config, under answer 11) are merged only by the maintainer. The implementer never approves a deployment. The rule is procedural: the implementer's token could still merge, and no GitHub control enforces it.
19. **Not vetoed (T2):** a `backup.downloaded` audit action that notifies every admin; the audit digest; exports exclude sessions, sign-in steps and throttle rows; a TOTP row under an unknown key gives a logged `503` instead of a `500`; `age-encryption` and `web-vitals` as new dependencies, each proven by its ticket's spike.
20. **The split and order** above is not vetoed (T1).
21. **D-092 item 1 is amended to job level:** "no job that references a token-holding environment runs on a pull-request event", proven per job by a test. The staging deploy jobs live in `ci.yml` (`needs: check`, `push` to `main` only); `workflow_run` is not used.
22. **The break-glass drill** runs on the CI admin itself. The holder then re-enrols it and updates its TOTP seed in `staging-smoke`. No data-fix creates admins.

**Returning as designs (T3):** the erasure ledger and "closed until reconciled" (T0.8d); the operator erasure (T0.8d); MFA codes and factors revived by a restore (T0.8c); the backup download screen and its notice wording (T0.8c); the error counter (T0.8e).

**Revert:** each answer reverts by a new entry. Answers 1 (once passkeys exist on the domain) and 2 (the audit rows) are one-way.

## D-105: The deploy pipeline as built (T0.8a; T2 unless marked, recorded before first use)

T0.8a builds D-092's pipeline under D-093 and D-104. The ticket plan (v3) was approved by an independent Opus review, and the maintainer answered its two questions (§11, below). Runbook: `docs/operations/deploy.md`.

**New places (D-062).** `pnpm architecture` enforces each rule, and links are refused in all of them.

| Path                                                                                                           | What it is                                                                              | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/deploy/package.json`                                                                                    | `@dar-alwaqar/deploy-tools`: the only package a token job installs                      | Wrangler is its only dependency, pinned exactly to `apps/api`'s version, with no scripts (a test asserts all three). `tools/` holds nothing else.                                                                                                                                                                                                                                                                                                               |
| `scripts/deploy/*.ts`, `scripts/deploy/lib/*.ts`                                                               | The steps that run in the build jobs and next to a token                                | Non-test files import only `node:fs`, `node:path`, `node:crypto`, `node:util` and other `scripts/deploy` files. Also banned: dynamic `import()`, `import.meta.url` and `import.meta.resolve`, `createRequire`, `eval`, `Function`, `dlopen`, `binding`, `getBuiltinModule`, any mention of `GITHUB_ENV`, `GITHUB_PATH` or `NODE_OPTIONS`, and computed access to `process`, `globalThis` or `Reflect`. Tests may also import any built-in, `vitest` and `yaml`. |
| `apps/api/data-fixes/` (with `staging/`)                                                                       | Reviewed SQL fixes, the only SQL `data.yml` runs besides migrations                     | Only `NNNN_name.sql` files and the READMEs. Fixes in `staging/` never run on production.                                                                                                                                                                                                                                                                                                                                                                        |
| `.github/workflows/deploy.yml`, `.github/workflows/data.yml`; `build-staging` and `deploy-staging` in `ci.yml` | Production deploy and rollback, the staging proofs, data operations, the staging deploy | The workflow policy test                                                                                                                                                                                                                                                                                                                                                                                                                                        |

**Token jobs.** A token job is any job with an `environment:`. `scripts/deploy/lib/workflow-policy.ts` checks token jobs against closed allowlists: workflow, job and step keys (no `shell`, `defaults`, `container`, `services`, `continue-on-error` or reusable workflows); exact job and step conditions; exact action commits and inputs; exact `env` maps; and an exact list of command lines and wrangler commands. Its test runs it over every file in `.github/workflows` (any extension other than `.yml` fails), with one broken fixture per rule. It guards against drift; a deliberate change can edit the policy too, which is why both are maintainer-merge-only.

- **Who and where:**
  - the environment is the literal `staging` or `production`;
  - `if:` requires `refs/heads/main`, plus a push event in `ci.yml`, and never uses `||`;
  - each job runs in the `deploy-<env>` concurrency group without cancel-in-progress;
  - permissions are `contents: read` only.
- **Actions:** only checkout, pnpm's setup, setup-node and download-artifact, SHA-pinned, with no cache.
- **What runs:**
  - the filtered install (`pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile --filter @dar-alwaqar/deploy-tools`);
  - wrangler by path;
  - `node scripts/deploy/*.ts`;
  - a few shell built-ins on `$RUNNER_TEMP`.

  No command line writes to `GITHUB_ENV` or `GITHUB_PATH`, and no `${{ }}` appears inside `run:` (in any workflow). `scripts/deploy` code is barred from naming them; a determined script could still reach them (residual below).
- **Secrets:** only in a step's `env:`. Cloudflare's secrets go only to steps that call wrangler, and the Worker's secrets only to `write-secrets.ts`.
- **The hardened wrangler call:**
  - it runs in an empty folder, `${{ runner.temp }}/wr`;
  - with `-c "$CONFIG"` (absolute), `--env-file "$RUNNER_TEMP/empty.env"`, a literal `--env`, and `CLOUDFLARE_API_BASE_URL` set in the step;
  - file arguments are absolute;
  - only the wrangler commands the policy lists may run.

  The detective check and the bare-deploy proof (removed by D-115) omit `--env` by design, and only they may. This closes the `.env` and config-redirect paths that could send the token elsewhere (spikes S10, S11).
- **Tracked config:** `pnpm hygiene` (`scripts/lib/tracked-config.ts`) refuses any tracked `.env*`, `.dev.vars*` (the example excepted), `.wrangler/`, pnpmfile, `.npmrc`, or any wrangler config other than `apps/api/wrangler.jsonc`.

**What a deploy trusts.**

- **The security inputs come from the checkout,** through `scripts/deploy/lib/target.ts`: the name, reachability, `APP_ORIGIN`, the required secrets, and whether the blocklist is enforced.
  - It uses its own strict JSONC reader, which refuses duplicate keys at any depth and anything beyond comments, trailing commas and a BOM.
  - It requires literal keys in each deployed environment: `name`, `workers_dev`, `preview_urls`, `routes`, `vars.APP_ORIGIN` and `secrets.required`.
  - It refuses `route`, `custom_domain` and `custom_domains`.
- **The artifact** is checked against a file allowlist. Its manifest (environment, commit, migration names, the hash of `index.html`; no secret and no ID, because artifacts of a public repository are downloadable) is a cross-check only.
- **A parity test** proves that the reader agrees with wrangler's `unstable_readConfig` on the real file, for both environments.
- `pnpm contract` runs `read-target.ts --check`, a structure check, so a config change that breaks the rules fails CI before any deploy.

**Checks around each deploy.** Each one fails closed and is unit-tested against recorded output:

- the Access check before anything, when the target is reachable (staging deploys and staging data changes);
- pending or unknown migrations refuse a production deploy;
- the blocklist count;
- the detective check that no top-level Worker exists (`if: always()`);
- the production smoke: health, the exact security headers, and a byte-identical `index.html`. Since 2026-12-29 (T1) both smoke checks ask again for up to a minute while the page is wrong, because one staging run met the older page 31 seconds after the deploy; a page that stays wrong still fails. The API is judged after the page is right, never on the older version's answers. A page that is wrong only some of the time can pass, and the log's "wrong at first" is the sign;
- rollback runs the smoke without the hash.

`deploy.yml` deploys production only for a commit whose `ci.yml` push run on `main` succeeded, and every production `data.yml` action requires the same. Every dispatch takes a typed confirmation. The staging build waits for `check` and the workflow linters.

**Deviations from the batch plan and the ticket plan.**

1. **The production token is created in T0.8f** [T1]: nothing in T0.8a can use it.
2. **Staging's post-deploy smoke moves to T0.8b** with `staging-smoke` [T1]. The check ships here, and production uses it.
3. **The blocklist count only warns, and only while staging is unreachable** [T2, flagged]. Enforcement follows reachability mechanically, so staging cannot become reachable with an empty list.
4. **Staging may keep the `.invalid` origin only while it is unreachable** [T2, flagged]. Production has no exception.
5. **Token jobs run `node scripts/deploy/*.ts` as well as wrangler** [T2, flagged prominently]. D-104 answer 3 said "runs only a pinned wrangler". The intent is kept, and enforced as far as a static check can: four built-ins, no process spawning or dynamic loading, the hardened call. The rest rests on maintainer-merge-only (residual below).
6. **The build job's `prepare.ts` lives in `scripts/deploy`** and uses the same reader as the token job, not `unstable_readConfig` in `apps/api/scripts` [T1]. One reader, guarded by the parity test, is simpler than two.
7. **The literal-keys rule is enforced by `read-target.ts --check` in `pnpm contract`,** not by `config-check` [T1]. It is the same rule, checked by the code that relies on it.
8. **The parity test** (`apps/api/scripts/lib/deploy-target-parity.test.ts`, in the `api-node` project) imports wrangler normally and runs the reader as its own process (`read-target.ts --json`), instead of importing it across folders [T1]. No architecture exception is needed.
9. **The generator lives in `apps/api/scripts/`,** next to the Worker's schema that validates its output [T1].
10. **Staging data actions and the proofs also need a typed confirmation** [T1].
11. **`yaml` 2.9.1 becomes a root devDependency** for the policy test [T2]. It was already in the lockfile. Biome's `noTemplateCurlyInString` is off for `scripts/deploy/**`, whose strings are GitHub expressions, not templates [T1].
12. **The generator supports Bitwarden (`bw`) and 1Password (`op`), not KeePassXC** [T3, decided by the maintainer on 2026-12-16]. `keepassxc-cli` reads the database password from the same stdin as the new entry, so the generator would have to receive and pass on that password. The maintainer chose to leave KeePassXC out and to use Bitwarden, so the generator never sees a vault password. Revert: a new entry, if a KeePassXC form that keeps the database password away from the generator is ever wanted.
13. **The generator takes the repository as `--repo owner/name`** and runs every command from a fresh empty folder [T1]. On Windows `gh`, `bw` and `op` may be `.cmd` shims that need a shell, and cmd.exe looks in the current folder first. Its arguments are constants or validated names, checked again before they reach the shell; values only ever go on stdin. Each password-manager entry's title carries its creation time, so a repeated run after a partial failure leaves an entry that can be told apart and deleted.

**Residuals, accepted.**

- **The filtered install** still puts the root devDependencies on disk (pnpm installs the workspace root's dependencies with any filter, spike S7). None of them runs: no lifecycle script and no pnpmfile runs, wrangler is called by path, and `scripts/deploy` loads nothing from `node_modules`.
- **Files that shape what runs next to a token** can be merged by the implementer: `pnpm-lock.yaml`, `pnpm-workspace.yaml`, the root `package.json`, `.node-version`, the generator and `scripts/lib/tracked-config.ts`. The controls are the independent review, CI (the policy, architecture, hygiene and version-equality tests), the 7-day release age (D-024) and the registry-only lockfile (D-054).
- **A compromised build dependency** can still shape the deployed Worker code. That is inherent to building, and limited by the same rules.
- **Reachability is read from the config,** so `workers.dev` switched on in the dashboard would go unseen. T0.8b runs the Access check on every deploy once Access exists.
- **`scripts/deploy` code runs next to the token,** and the architecture rule limits what it can name, not what it can do with files. A merged script could still overwrite files in the workspace (the wrangler binary, `wrangler.jsonc` after it was read) before a later wrangler step. The control is that `scripts/deploy/**` is maintainer-merge-only, which is procedural (D-104 answer 18).
- **The staging token is account-wide** (D-092, D-104 answer 3). It runs without approval on every push to `main`, and could change production. The production reviewer is therefore only as strong as the review of what reaches `main`.

**The maintainer's answers on the ticket plan (T3, 2026-12-15).**

1. In the maintainer's words, the generator hands the keys to the password manager through its command-line tool. It supports Bitwarden (`bw`), 1Password (`op`) and KeePassXC (`keepassxc-cli`), chosen with `--vault <bw|op|keepassxc>`. The values are piped through the tool's stdin, so nothing touches the disk or the screen, and the generator stops before generating anything if the tool is missing or not signed in. As built, KeePassXC is left out, by the maintainer's later decision (deviation 12).
2. The merge-only list stays as D-104 answer 18 wrote it. `.github/workflows/**`, `scripts/deploy/**`, `tools/deploy/**`, `apps/api/wrangler.jsonc` and `apps/api/data-fixes/**` are merged by the maintainer only, so this ticket's pull request is too. The other files above may be merged by the implementer under D-066. The ticket plan's wording listed `tools/**` among the implementer's files; D-104 answer 18 names `tools/deploy/**`, and the stricter reading applies.

`scripts/lib/architecture.ts` stays off the merge-only list: weakening a rule there cannot by itself change what runs next to a token, because the files it guards are merge-only themselves.

**Revert:** remove `build-staging` and `deploy-staging` from `ci.yml`, and delete `deploy.yml` and `data.yml`. Nothing else depends on them. The places and their rules can stay.

## D-106: Remote operator commands, the breached-password data and the staging fixes (T0.8b part 1; amends D-087, D-095 and D-097)

**The maintainer's answers (T3, 2026-12-17), for building the rest of T0.8 while the Cloudflare account awaits Workers Paid.** The first staging deploy applied the migrations, and was then refused: CPU limits need the Paid plan (code 100328).

1. Each ticket ends as an open, reviewed pull request, stacked on the one before. The maintainer merges them in order.
2. Staging's `workers.dev` subdomain is `webapps-jo`, renamed to name no one (D-104 answer 4).
3. Erasures are also recorded outside the database, and repeated after a restore while the app is closed. An operator command erases a named person. Built in T0.8d, with its own entry.
4. After a restore, every session ends and every admin's second factors and codes are cleared. One admin is reset with break-glass, and resets the others. Built in T0.8c, with its own entry.
5. Errors are counted in Analytics Engine without personal data. Admins get at most one notice a day, from 10 errors in an hour. Built in T0.8e, with its own entry.
6. New screens and wording are built from the existing design, and approved from screenshots before their merge.
7. **The UNIQUE guard (amends D-095).** It is reached only when two registrations of one passkey race, so no normal flow can prove its remote text. The remote NOT NULL proof is accepted for both, because they share D1's error wrapper. If the UNIQUE text differed, the result would be a rolled-back 500 in that race, with nothing stored.
8. **The shared account (residual, accepted).** The Cloudflare account also holds another project of the maintainer's. A separate account was recommended, because Workers and D1 tokens reach the whole account (D-092). The maintainer declined: that project runs only locally. Revisit this if it is ever deployed there.

**Remote operator commands (T2, flagged: a new pattern; amends D-097's runner).** `bootstrap:admin` and `break-glass:mfa` take `--remote <staging|production>` (D-104 answer 10). They call D1's REST API directly, not wrangler.

- **Why not wrangler:** its remote `--file` uploads the SQL, with a name and a password hash in it, to separate storage whose region and retention are not documented. `--command` would put them on a command line. A direct request needs no file, no child process and no wrangler log.
- **Values:** text is bound, because D1's query insights keep the SQL text for 31 days but not bound values. Integers and NULL are literals. The API types parameters as strings, and an integer compared with a bound string in an expression without affinity is always smaller, which would silently disable break-glass's ten-minute guard.
- **Before any change:** the environment's name is typed. A preflight refuses if the API does not bind text as text, if the clocks differ by over a minute, or if the applied migrations are not exactly this checkout's.
- **The token and account ID** are typed into hidden prompts, held only in the process, and never read from the environment. Inherited Node and proxy settings that could weaken, redirect or print the connection are refused (proxy variables too, because importing wrangler installs an agent that reads them). Errors show only a status and Cloudflare's numeric codes.
- **Confirmation (also on the local database):** bootstrap reports an admin only after reading back the account, the role, this run's audit entry, the MFA grant, the forced change and a hash that verifies. Before, it checked only that an account row existed. Anything else is "uncertain": it shows the login code and person ID, never the password. A failed request is never taken as proof that nothing was stored: the state is read three times, at once and after 5 and 10 more seconds. Bootstrap shows the login code and person ID before it writes, so a closed window cannot lose the only admin.
- **Not verified until the staging drill:** whether the API's `batch` is atomic, and how it types parameters. Nothing relies on the first (tests cut a run after every statement and repair it), and the preflight checks the second.

**The breached-password data (T1; completes D-085).** Migrations 0006 and 0007 hold 46,483 keys from SecLists' NCSC 100k list, at commit `1a7bb9127eca9e6ff2fc0301c597fe6e16a0cb56`, SHA-256 `c2e5696882c603b76bb67a47ee970897e5a76fc4c3f5547abe3d0ca340c576e0` (D-091, D-104 answer 12). Only the keys are committed, never the list. There are two files because a migration is sent as one request, and the size accepted is not documented. Tests that build a database per file leave this data out; `blocklist-migrations.test.ts` covers it.

**The staging fixes (T2, flagged; amends D-087's list of audit writers outside the Worker).** `data-fixes/staging/0001` creates one synthetic account with no role, an unusable password hash, and its `account.created` entry. `0002`, `0003` and `0004` must be refused by the three audit triggers. They target only that entry.

**Wrangler flags (T1):** a test checks every flag in the deploy policy's allowed commands against the pinned wrangler's own help.

**Staging reachable (T2, part 2; completes D-042).** `workers_dev` is on and `APP_ORIGIN` is staging's `workers.dev` address.

- The deploy reader requires that address to be exactly this Worker's name, one label, then `workers.dev`, so the Access check asks the address that `workers_dev` opens. The label itself is not pinned: a wrong one fails the check unless that host is also behind Access. Staging may have no route.
- The Access check asks for the page and an API route, because an Access application can be limited to a path. Only a request with no answer is retried.
- It runs again straight after the deploy, even if the deploy step failed, because a failed step may still have put a version live. `deploy.md` gives the immediate action.
- **Residual:** the check runs only with a deploy or a staging data run, so Access switched off in between goes unseen until the next one. It proves that Access answers on two paths, not who the policy lets in.

**The staging smoke job (T2, part 3; completes D-104 answer 4 and D-095's remote proof).** `staging-smoke` runs after each staging deploy, in an environment that allows `main` only and holds no Cloudflare or Worker secret.

- **Plain requests, not a browser** (the plan had a Playwright suite in `apps/web/e2e-staging/`). A browser suite would run the whole npm dependency tree next to the smoke credentials. This one is in `scripts/deploy`, uses Node alone and installs nothing. The cost: the browser's own behaviour is proven only by `pnpm e2e` against the same build, and by the maintainer's phone tests.
- **Redirects are never followed,** so the service token goes only to staging's own origin. Output is fixed names, statuses and problem codes.
- **The whole job is fixed** in `workflow-policy.ts`: any difference fails `pnpm check`.
- **The cost of a failure:** `ci` on `main` is red, so that commit cannot go to production.
- **The admin it signs in as** is synthetic, and exists on staging only.
- **Residual:** the suite proves which page is live, not which API version. The public health route shows no version, by design.

**Revert:** for part 3, remove the job and `staging-suite.ts`. For part 2, set `workers_dev` to false, restore the placeholder origin and revert part 3 with it. For part 1, remove `--remote` and `remote-d1.ts`; the local path stands alone. The data migrations are forward-only; a later migration can empty the table.

## D-107: Erasures that survive a restore, closed mode and scheduled jobs (T0.8d; amends D-089, D-098 and D-104 answer 10)

**Structure (new places, D-062).**

- `platform/jobs/`: the scheduled-job port and its runner.
- `platform/storage/`: the object-store port over R2.
- `modules/erasure/`: the erasure ledger and the operator's requests. It uses `people` and `accounts` through their entry files; neither imports it.

**Closed mode (T3, approved: D-106 answer 3).** `SERVICE_MODE` is `open` or `closed`, a variable written out for each environment.

- **Why a variable:** a flag in the database would be rolled back by the very restore it protects.
- **Closed:** every API path, unknown ones included, answers 503 `service_unavailable` before the origin check, the cookies or the body are read. No request reaches the database. Only `/api/health` stays open.
- **The app** shows its own closed screen and message instead of a connection error.
- **The smoke checks** ask a protected route and require the checkout's mode: 401 when open, 503 when closed. While staging is closed, its suite skips sign-in, so a drill does not turn `ci` red.
- **Changing the mode** is a deploy: edit `SERVICE_MODE` in `wrangler.jsonc`, run `pnpm generate`, and commit both files. `pnpm check` passes with either environment closed.
- **A rollback is refused** while the checkout or the live app says closed: an older version could open the service before the erasures are repeated. The live app is asked because the checkout may already say open. An app that does not answer does not block the rollback.
- **Residual:** re-running an old deploy or rollback run uses its own old commit, and could open the service. The runbook forbids it, and production still needs its approval.
- **Residual:** a commit checked while staging is closed passes `ci` without the sign-in checks. Except for the closing and the reopening themselves, ship to production only a commit whose suite ran open.

**Scheduled jobs (T2).** A module builds its job, and `createJobs` in `app.ts` lists them in order of importance.

- **The runner** gives each job its own trace (origin `cron`) and one line about its outcome. A thrown error does not stop the next job, and the run then shows as failed in Cloudflare. Running out of CPU time does stop the rest, so the order matters.
- **While closed,** a job runs only if it sets `runsWhenClosed`, so nothing copies people the restore brought back.
- **Schedules** live in `platform/jobs/schedules.ts`, in UTC. `pnpm contract` requires exactly these in every environment.
- **The first job, `accounts.cleanup`,** runs daily at 03:30 in Amman. It removes the idle login-throttle rows and expired sessions that sign-in would, in rounds, at most 50,000 of each a day. That is at most 100 D1 statements, within Workers Paid's limit and above the free plan's. It warns when rows are left: a flood from several addresses can create more than that in a day, and the table then grows until the flood ends.

**The erasure ledger (T3, approved: D-106 answer 3).** Each erasure is also recorded in an R2 bucket, outside the database: one object per person, `erasures/v1/<person ID>/<anonymised|deleted>`, whose body holds the time. No name, code or reason. Entries are kept until the data-protection gate sets a period (D-020).

- **No outbox table.** The erased person's row stays as a tombstone and commits with the erasure, so it is the atomic record D-027 asks for.
- **The job `erasure.ledger`** compares the two every five minutes. A tombstone missing from the ledger is written there.
- **While open, nobody is erased on the ledger's word.** Someone who is in the ledger but active is reported as an error, `erasure.ledger_difference`. A wrong bucket or a forged entry could otherwise delete people.
- **While closed, the job writes nothing.** An empty or wrong bucket would otherwise fill up from the restored copy and hide that the ledger was lost.
- **The bucket** is in the EU, one per environment, and `pnpm contract` refuses a shared one. Without it the Worker serves only 503s and runs no job (D-111), and its code can neither overwrite nor delete an entry. No request handler receives it.
- **Residuals:** an erasure waits up to five minutes for the ledger, or longer while R2 fails, which is logged with its age. Whoever can write to the database can forge a tombstone, which then becomes durable. The ledger is lost with the Cloudflare account.

**The account holder's requests (T3, approved: D-106 answer 3).** `erase:person`, `erasures:reconcile` and `erasures:status` run on the holder's computer. They only store a row in `erasure_requests` (migration 0008), and the job `erasure.requests` carries it out every five minutes with the normal erasure service, so there is no second implementation and no endpoint.

- **These three commands join the list in D-104 answer 10** (confirmed by the maintainer on 2026-12-18: the answer named only "an operator erasure").
- **A request holds** opaque IDs, what was confirmed, counts and times. It never holds a name. A request that has not begun within an hour, or that began and then erased nobody for an hour, is given up. It is deleted 24 hours after it finishes. Its ID is the audit entry's request ID.
- **Open: one person at a time, at most five a day (T2).** A place is taken before the erasure, so a failing ledger cannot bypass it. The cap limits what a stolen D1 token can do through the app. It does not limit the token itself, which can write any table.
- **Closed: preview, then reconcile.** The preview changes nothing and cancels every other request, also between two people of a running one. The reconciliation starts only if the number of people is exactly the one typed; an empty ledger, entries missing from it and no remaining admin each need a typed phrase of their own. Every later run checks the same again. It erases 20 people per run, and ends only when a fresh comparison finds no difference.
- **The last admin:** the erasure's own batch requires that an active admin remains, unless the operator allowed otherwise. `erasePerson` takes this as an optional condition (`onlyIf`, amends D-089), so two overlapping runs cannot remove the last two.
- **Every step can be repeated.** A killed run's request is taken again after ten minutes, and refused after five runs in a row without a result.
- **A copy older than migration 0008** has no table: the job logs it and does nothing until `data.yml` has migrated.
- **Residual:** a forgotten reconciliation is only logged until alerts exist (T0.8e).
- **Residual:** if a restore point lies inside a reconciliation of the last hour, that request can go on before the new preview. It then erases only people in the ledger, no more of them than the number typed, and may add as many missing entries as were accepted then. Those entries no longer show as missing in the new preview.
- **Residual:** someone the ledger calls deleted but who is only anonymised here cannot be deleted by this tool (D-089). The comparison shows the number.
- **CPU:** in Node, with an in-memory database, a comparison and 20 erasures took about 16 ms; with 1,000 ledger entries 24 ms, with 5,000 47 ms. The limit is 80 ms. Workers' own figures come from the staging drill.

**A missing MFA key (T2; amends D-098).** If a stored app secret names a key that is not in the ring, the answer is 503 `service_unavailable` for every code, and nothing is charged: the fault is ours. It was a 500 after the charge. The secret's key is therefore looked up before the charge; in every other case the charge still comes first. A recovery code under a missing key still looks wrong, and `auth.mfa_key_unknown` names the key ID for both. The app shows the general "stopped for maintenance" text for this 503; a better text needs the maintainer's approval (follow-up). `docs/operations/mfa-keys.md` covers changing and retiring keys.

**Revert:** the jobs, the ledger and the commands are additions. Removing the ledger brings back D-104's blocker, so no restore could reopen the service. Migration 0008 is forward-only; an unused table is harmless.

## D-108: Nightly backups in a second Worker, and their download (T0.8c part 1; applies D-104 answer 11, amends D-062 and D-087) (amended by D-119, D-120 and D-121)

T0.8c is split. This part covers the export and the weekly download. The importer, the sign-in reset after a restore, the restore runbook and the drills wait for the maintainer's answers and come as part 2. **Until part 2, a backup can be decrypted and read with the `age` tool, but no tool restores it.**

**A second Worker (T3, approved: D-104 answer 11).** The encryption library brings the API bundle to 226 KB against its 200 KB ceiling, so the export runs in `dar-alwaqar-jobs-<env>`.

- **Reading of answer 11 (confirmed by the maintainer on 2026-12-18):** only the export moves. The answer binds this Worker to the database and the backups bucket only, and the erasure jobs need the ledger bucket.
- **It is bound to `DB` and `BACKUPS` only.** It has no request handler, no address, no secret and no assets. `pnpm contract` checks this in every environment.
- **New places (D-062):** the entry `apps/api/src/jobs.ts`, its configuration `apps/api/wrangler.jobs.jsonc`, and `modules/<name>/jobs.ts`, a module's second entry file. `jobs.ts` may import only platform and those entries, never `app.ts` or a module's `index.ts`, because they bring in the routes. A module's `jobs.ts` may import its own service and model.
- **`SERVICE_MODE` is the same in both Workers:** `pnpm contract` refuses a difference. Otherwise the export could copy erased people, whom a restore brought back, into an object locked for 35 days.
- **One deploy run deploys both,** the API first, so a failing jobs deploy never keeps the API from closing. Nothing is restored until the whole run is green. A rollback moves only the API; the jobs Worker is fixed forward.
- **Guarded path:** its configuration joins the paths in D-104 answer 18, now merged under D-112.

**The export (T1, inside D-028 and D-041).** Every night at 03:00 in Amman, one D1 batch reads every included table in one transaction. The rows are encrypted with `age` to the environment's public key, and written once as `exports/v1/<UTC time>-<random>.age`.

- **The format, version 1,** is JSON lines: a header with the version, the environment, the time, the applied migrations, and each table's columns and row count; then one array per row, in the header's order; then a last line with the total, so a cut file is recognised. Locked objects outlive code, so a change needs a new version.
- **Every table is classified** as included or excluded with a reason. A test compares the list with the migrated schema. At run time a table or column the list does not know is an error in the log, after the backup is written; columns come from the database, so a new one is never lost.
- **Excluded:** sessions, sign-in steps and throttle rows (D-104 answer 19); the breached-password list, which the migrations bring; erasure requests, which live for a day; and the four tables of admins' second factors and codes (**T2, flagged:** wider than answer 19). A restore clears the factors anyway (D-106 answer 4), so copying them would only add exposure.
- **At most 5 MB before encryption,** with a warning from 2.5 MB (**provisional:** local tools enforce neither the memory nor the CPU limit, so the staging drill confirms it). Measured in Node, 4.8 MB of plaintext peaks at 63 MB of memory and 156 ms of CPU, and 9.6 MB at about 110 MB and 281 ms, too close to 128 MB and `cpu_ms` 300. The rows and the text are released before encryption. The next step is the one in D-028: read the audit log in pages.
- **`cpu_ms` is 300,** the ceiling of D-077 (**provisional,** measured on staging).
- **A missing backup is noticed:** a killed run logs nothing, so the API Worker checks every day and logs an error when the newest backup is older than 36 hours.

**The secrets scan skips `.wrangler/tmp/` (T2).** Wrangler leaves its temporary bundles there, git-ignored like `dist/`, and the library's own source trips a generic rule. Nothing there is ever committed, and the history and everything else stay scanned.

**Keys.** `age-keygen` makes a post-quantum hybrid pair by default, and that is the kind to use: backups hold children's data, and a stolen file can be kept until old encryption falls. A classic key works too. `BACKUP_RECIPIENT` is the environment's public key, or `unset` until the account holder makes the pair. While it is unset the job fails with an error every night, and a production deploy is refused. Only `platform/crypto/age.ts` may import the library, and only `jobs.ts` may import that file.

**The download (T3, approved: D-040, D-041, D-104 answer 19).** An admin with a second factor and a password entered in the last five minutes downloads the newest backup. The request names the backup the screen showed, and the API can only list and read the bucket.

- **`backup.downloaded`** is recorded before the first byte, about the admin themself, with the backup's time, size and SHA-256. Every admin sees it. It means the download started; the transfer can still fail.
- **`detail.sha256` (T2):** a seventh builder for audit details (amends D-087), 64 hex characters only.
- **The hash shows which file was taken.** It does not prove who wrote the file: the public key is public, so anyone who can write to the bucket can make a valid one.

**Residuals.**

- A compromised jobs Worker can read the whole database, as the API Worker can.
- Backups are lost with the Cloudflare account, except for the weekly copy.
- The bucket lock can be removed by whoever can edit the bucket's settings.

**Revert:** remove the second Worker and the endpoints. Objects already written stay until their retention ends.

## D-109: Observability: error counts, alerts, the audit digest chain and the web app's reports (T0.8e; applies D-104 answer 19 and D-106 answer 5; amends D-062, D-084 and D-087)

The maintainer approved the plan's questions on 2026-12-18 (answers 11 to 15 of the batch 2 report). Each line below is T1 unless marked.

**Counting errors.** An Analytics Engine dataset per environment, bound as `ERRORS` (`dar_alwaqar_<env>_errors`, checked by `pnpm contract`). The API Worker writes one data point per 500, failed job and unknown schedule, and per error the web app reports. Each point holds only the source (`api`, `job`, `browser`) and a closed kind, never a message, path, ID or address. A failed write never throws. A missing binding turns the API to 503s and fails the cron runs (D-111). Analytics Engine writes are not billed today, and the volume is tiny.

**Reading the counts (T3, approved: answer 15).** Cloudflare documents a Worker binding for Analytics Engine SQL, but not its price or limits, so the documented and priced SQL API is used. The token is an optional secret, `ANALYTICS_READ` = `<account ID>:<token>`, where the token is the account holder's read-only "Account Analytics: Read" token for that environment. It reaches only the alert job. A malformed value stops the Worker loading, and the value is never logged. While it is unset, the alert job raises the alerting notice (below), except in development.

**Alerts (T3, approved: answers 11 and 12).** They reach every admin as security notices, through the audit log, so no new channel is needed.

- **Server errors:** every five minutes, the last hour's counts. Ten or more API and job errors raise one `service.errors` notice a day, with the web app's count as detail only, because anyone can send those.
- **The critical class** raises `service.alert` on its first occurrence, at most once a day per kind:
  - `backup_missing`: the daily freshness check;
  - `audit_digest`: a mismatch, or no digest for 36 hours;
  - `erasure_ledger`: a revived erased person while the service is open, which also covers a reconciliation forgotten before reopening;
  - `alerting`: the counts could not be read, or the token is unset.
- **`alerting` on the first failed read (T2, provisional; the plan said after 24 hours):** after one retry in the same run. Counting the hours would need a state table (T3, a schema change). The 24-hour deduplication keeps it to one notice a day during an outage of Cloudflare's API.
- **No job runs while the service is closed.**
- **Jobs run at the trigger's scheduled time.** The runner gives every job of a run the cron's `scheduledTime` as `now`, so a daily job's runs are exactly a day apart. Before this, a run that started a moment earlier than the day before fell inside the 24-hour deduplication, and its notice was silently dropped. The independent review found this.

**The `component` audit subject (T3, approved: answer 13; amends D-087).** `subject_type` gains `component`, a part of the system, used only by the `service.*` actions, which are written by nobody (actor null). Each component ID is the first 128 bits of the SHA-256 of `component:<name>`, for `server`, `backup`, `audit-digest`, `erasure-ledger` and `alerting`. A test recomputes them. No person's random ID can take one by design, and the subject type is validated by zod, not a CHECK, so no table changes. Deduplication is per action and component, written as a condition of the insert, so two runs at once write one notice.

**The audit digest chain (D-104 answer 19).** The jobs Worker writes one digest a night after the export, into the backups bucket (`digests/v1/`, under the same 35-day lock), and runs even when the export failed.

- **The digest** is `sha256 = SHA-256((prev ?? '') + '\n' + one line per row)`, for rows `fromId < id <= lastId`. Each line is a JSON array of a fixed list of eight columns, so a column added later changes no old digest. Each digest also holds `allSha256`, the same hash over every row up to `lastId` with no `prev`, which is what `audit:digest --up-to <lastId>` prints.
- **Each night verifies the current chain** against the whole log: links, row counts and hashes, and the newest digest's `allSha256`. The verdict, `first`, `match` or `mismatch`, is written into the new object. A mismatch, or a malformed object, starts a new chain over the whole log, so a rewrite shows once.
- **`allSha256` keeps the oldest rows covered.** The bucket lifecycle deletes digests after 40 days; without it, the rows of expired digests would never be checked again. The independent review found this.
- **The API Worker's daily check** looks at the last 48 hours' verdicts and raises a notice for a mismatch not yet told about, that is, written after the last `audit_digest` notice. One mismatch is one notice, and a day whose check failed does not lose it. It also raises the notice if no digest is less than 36 hours old.
- **Measured (provisional until staging):** the nightly work, in Node, takes about 90 ms of CPU and 18 MB for 20,000 audit rows, and 400 ms and 106 MB for 100,000, against the jobs Worker's 300 ms and 128 MB, which the export shares. Each row's line is made once. Past 30,000 rows the digest is written with a warning. The next step, before that, is to page the read, as D-028 plans for the export.
- **Verification starts at the last restart (T2, flagged; the plan said every digest in the bucket).** After a legitimate restore, the older chain can never verify again: re-checking it would raise a false alarm every night for 35 days.
- **What it guards against:** a rewrite of old rows through the database, such as a leaked D1 token or a wrong data fix, by someone who cannot write to the bucket. Writing a digest needs the Cloudflare account itself. Against that, the off-platform backups and `audit:digest` are the check, since earlier nights' digests and backups can be neither changed nor deleted while locked.
- **An expected mismatch:** a restore, or a purge under the retention policy, gives one mismatch. The runbooks say so. It would also mask a rewrite made in the same window (residual).

**`audit:digest` (amends D-084, T2, flagged).** An operator command reads a decrypted backup from standard input and prints the first and last row ID, the row count and the hash, with `--after`, `--up-to` and `--prev` to recompute one nightly digest exactly.

- It handles no key, and writes nothing to disk.
- It refuses a cut, encrypted or foreign file, and never repeats its input in an error.
- It keeps its own copy of the column list, because maintenance tooling may not import a module.
- Its test (`scripts/lib/audit-digest.test.ts`) imports the audit model's digest file and the backup format, to prove that the command's hash equals the job's over the same rows.

**The web app's reports.** These are two public routes, `POST /api/reports/error` and `/api/reports/vitals`, in a new module, `observability`.

- **Same origin.** The reports go to our own API, so there is no third party and no CSP change, and the CSRF check applies as to any write.
- **Closed values only.** Bodies are strict and hold closed lists and capped integers only: no message, stack, URL or ID can be sent. The web types are generated from the contract, so the lists cannot drift.
- **A limit per address,** with its own namespace (`REPORT_IP_LIMITER`, 30 a minute) and separate budgets for errors and vitals, so a classroom behind one address still reports its errors. Over the limit the report is dropped with the same 204.
- **No database access.**
- **Error reports** are logged as `browser.error` and counted, except kind `network`: a failed request on mobile data is logged, never counted towards an alert.
- **Vitals** are logged as `browser.vitals`: LCP, INP and CLS, the area and a coarse device class.
- **Sent with `fetch` and `keepalive` (T1),** not `sendBeacon`, so the body is JSON with its content type. At most five error reports a page, each kind and name once, and never retried. Errors from other origins (extensions) are dropped. All three error boundaries report, and a source-scan test keeps it so.
- **`web-vitals` 6.2.3 (T2: a new dependency).** It is approved in D-104 answer 19, has no dependencies and no install scripts, and is older than the release-age rule. It loads after the page, through `platform/telemetry/vitals-lib.ts`, its own 3.1 KB chunk, which `budgets.json` places.

**A route may lower its own body limit (T2, a new pattern).** `defineRoute` takes `bodyLimitBytes`, checked first, before any guard. Only a value below the API-wide limit is accepted.

**`pnpm contract` checks the report limiter's settings,** 30 a minute. A page sends at most five error reports and one vitals report.

**One layout per layer.** The audit module had `model.ts` beside `model/` and `service.ts` beside `service/`. They are now `model/actions.ts` and `service/notices.ts`, and ARCHITECTURE.md says a layer is a file or a folder, never both.

**Measured.** API Worker bundle 173.0 KB gzip (was 170.2 KB; cap 200 KB). First loads: student 94.7 KB and admin 98.7 KB (was 97.3 KB). Jobs Worker 167.8 KB.

**Residuals.**

- Field vitals and the alert read are proven locally only, until staging runs (Workers Paid). The p75 query on staging is pending, never passed.
- Anyone can send well-formed error reports, from many addresses: the limit is per address. They can raise the web count shown in a notice, never the alert, and the Workers Logs volume, which is billed past the included amount.
- A mismatch caused by a restore or purge masks a rewrite in the same window.

**Revert:** remove the module, the two jobs, the dataset binding and the web telemetry. The digest objects stay until their retention ends. The `component` entries stay in the append-only log, which is why answer 13 was T3.

## D-110: Restoring: the importer, Time Travel and migrate-up-to in `data.yml`, and the sign-in reset (T0.8c part 2; applies D-104 answer 4 and the maintainer's answers A–F of 2026-12-18; amends D-084, D-087 and D-108) (amended by D-130)

This part makes a backup restorable. Every step runs while the service is closed, in the order of `docs/operations/erasure.md`, and is written down in `docs/operations/restore.md`. **None of it has run on Cloudflare yet:** the drills wait for staging (Workers Paid), and until they pass, the steps are proven only against the real schema in local tests.

**The importer (T3, approved: answers A and E).** `backup:import --file <backup.age> --remote <env>` is an operator command on the account holder's computer.

- **It decrypts in memory.** It asks for the environment's age private key with hidden input, before any database secret, and no decrypted copy is written. JavaScript cannot wipe the key or the plaintext afterwards; the command drops its references and exits. The decryption is `decryptAge` in `platform/crypto/age.ts`, the one file that may import the library (D-108). **D-084 amendment (T2):** this makes the importer the second user of that file, outside the Worker.
- **It refuses anything the export could not have written:** another format, unknown or missing tables or columns, counts that differ from the lines, a cut file, a value that is not text, a safe integer or null, a control character, a repeated primary key.
- **It refuses the wrong target.** The backup's environment must be the `--remote` one, and a production backup never goes to the local database (its statements pass through a temporary file there). The database's migrations must equal the backup's exactly, and the backup's must begin the checkout's. The database may hold no row the backup does not hold identically, so two datasets are never mixed.
- **It inserts parents first,** each row guarded by its primary key (`INSERT … SELECT … WHERE NOT EXISTS`, since `ON CONFLICT` would trip the audit log's trigger), 50 to a request. Then it reads every table back in pages and compares row by row. Running it again completes an interrupted import.
- **The file's SHA-256 must be the recorded one** (`--sha256`): the object's metadata, or the operations log for a weekly copy. Anyone who can write to the bucket can make a valid backup with the public key, so a file that is not the recorded one is refused before the key is asked for.
- **It shows the backup's time and row counts,** and asks for `IMPORT <rows>`. It prints only its own refusals: another error's text could quote a row.
- **Two narrow exceptions in existing guards.** The importer joins the scripts that may write `account_roles` directly (`roles-guard.node.test.ts`): it writes into a database with no sessions. And the shared preflight of the operator commands accepts the backup's migrations instead of the checkout's, for the importer only.
- **Its table list is a copy** (D-084: maintenance tooling may not import a module). A test compares it with the backup module's.

**Migrate up to a chosen migration in `data.yml` (T3, approved: answer A).** wrangler has no "up to" option. The job removes the later migration files from its own throwaway checkout, after checking every file against the migrations lock, then runs the usual pinned apply. A new step reads `d1_migrations` and confirms the database is at exactly that migration; it runs after every `migrate`, so a plain one is confirmed too.

**A Time Travel restore in `data.yml` (T3, approved: answer B).** The action takes a bookmark, or a whole-second UTC time within the last 30 days, validated before any job holds the token.

- **wrangler restores without asking** when given `--json`, and in CI it would answer its own question with yes anyway. The gates are the typed environment name and, on production, the maintainer's approval of the environment.
- **Both bookmarks are recorded** in the job summary: the restore point and the undo point. **Both environments** also record a bookmark before the change (T1: staging did not), so the undo point survives a restore output that cannot be read.

**Both need the service closed (T2, approved on 2026-12-19).** The checkout must say `closed` (`read-target.ts --closed`). A restore also needs proof from the database itself that the Worker ran closed: an erasure preview or reconciliation that finished in the last 6 hours, which the Worker carries out only while closed. The workflow cannot ask the live app, because Cloudflare Access answers for it. A migration up to an older one does not need that proof, because it is meant for a new, empty database, which may not hold `erasure_requests` yet (answer 3 below).

- **The policy pins all of it:** each step's command, condition and environment variables, and the two new inputs reach only their own step through `env:`. Mutation tests prove each weakened gate fails.

**The sign-in reset (T3, approved: D-104 answer 4 and answer F).** `data-fixes/closed/0001_signin_reset_after_restore.sql` is a reviewed data fix that `data.yml` runs.

- **`data-fixes/closed/` (T2, new place):** fixes for a closed service only. `data.yml` refuses them unless the checkout says `closed`, so the reset cannot run again after reopening, when admins have set up new factors.

- **It ends every session and sign-in step, and removes every second factor and code.** That is the state an export restore leaves, since those tables are not in a backup. With no second-factor state, sign-in answers `mfa_grant_required` and never offers enrolment, until `break-glass:mfa` resets one admin face to face, who then resets the others.
- **It refuses itself unless a restore's erasure preview or reconciliation finished in the last 6 hours.** Its first statement then fails on purpose (`json()` of a sentence), and every other statement carries the same condition, in case D1 does not stop at the first failure; a test runs each statement on its own. **New pattern (T2):** a data fix that guards itself with a condition on the database. wrangler 4.169.0 imports a remote `--file` and says a failed import returns the database to its original state. **A drill item:** confirm that, and that a second run of the same file (wrangler skips the upload of a file it has seen) still applies it.
- **It writes `mfa.cleared_after_restore`** for each admin, which every admin sees in the notices (**T2,** a new audit action, amends D-087). Its wording is approved (answer 1 below).
- **A second run while closed deletes and writes nothing:** nobody can sign in to set up a factor. The runbook says to run it once.

**The maintainer's answers of 2026-12-19 (T3, all as recommended).**

1. The wording of the five T0.8e notices (D-109, as in the screenshots) and of the title of `mfa.cleared_after_restore`, «إلغاء التحقق بخطوتين بعد استعادة البيانات», is approved.
2. The T2 items above are kept: the closed gates, `data-fixes/closed/`, the self-refusing data fix, the new audit action and the D-084 amendment. They are no longer provisional.
3. A migration up to an older one needs only the checkout to say closed, without the database proof.

**Residuals.**

- If the service had to be closed in the dashboard, no erasure preview can run, so `data.yml` refuses a Time Travel restore until a closed version is deployed.
- The jobs Worker cannot be asked whether it is closed; the deploy run checks its live `SERVICE_MODE` when closing (D-108).
- The importer runs on one computer with the private key in memory; a compromised computer exposes both.

**Revert:** remove the two `data.yml` actions with their steps and policy entries, the importer and the data fix. The `mfa.cleared_after_restore` entries stay in the append-only log.

## D-111: Bindings are checked on first use (T3, applies D-058's fallback; approved by the maintainer on 2026-12-22)

**Evidence.** The first staging deploy on Workers Paid (run 49906343856, attempt 2) was refused by Cloudflare's upload check (code 10021) with `ConfigError: Invalid configuration: DB (binding_missing)`, thrown by `requireD1` at global scope. Wrangler had sent the `DB` binding, and `loadConfig` had passed on the line before, so the vars and secrets were visible at global scope and the D1 binding was not. Local workerd (`wrangler dev`, Vitest) gives every binding at global scope, so `pnpm check` could not see it. The exact cause on Cloudflare's side is unconfirmed.

**Choice.**

- The vars and secrets are still validated at global scope (D-058): invalid configuration still stops the Worker from loading.
- Every binding is checked on the first use of an isolate, from the handler's `env`, by one loader (`depsFor` in the Worker entry) that every handler shares. Each Worker entry, the jobs Worker included, follows the same pattern.
- A missing binding is logged once per isolate (`config_invalid`, with every missing key and code, never values), and the result stays failed for the isolate's life.
- `fetch` then serves only `503 internal_error` for every path, health included, with the app's security headers, request ID and access log. No request reaches a module.
- A `scheduled` handler throws instead, so the cron run fails visibly and no job runs.
- Any binding the app needs is checked, so a missing optional one (such as an analytics dataset) also turns the whole API to 503. That is deliberate: a Worker missing part of its declared config is misconfigured.
- An error other than a missing binding is not cached: it surfaces as the platform's error page, and the next request tries again. Either way nothing is served by a module.

**Trade-off.** A misconfigured Worker now deploys and answers 503 instead of failing the upload. `pnpm contract` still checks every environment's Wrangler config, and the staging smoke check after each deploy (T0.8b) sees the 503 on the live app. A failed isolate stays at 503 until Cloudflare recycles it, even if the binding was missing only briefly; the cause on Cloudflare's side is unconfirmed, so this is the fail-closed side of that doubt.

**Revert:** move the binding loads back to global scope in `apps/api/src/index.ts` and restore the startup tests, once Cloudflare's upload check gives D1 at global scope.

## D-112: The implementer merges the guarded paths too (T3, approved by the maintainer on 2026-12-25; amends D-104 answers 3, 11 and 18, and D-105) (amended by D-116)

**Context.** The maintainer asked for a more independent implementer. Until now only the maintainer merged changes to the guarded paths: `.github/workflows/**`, `scripts/deploy/**`, `tools/deploy/**`, `apps/api/wrangler.jsonc`, `apps/api/wrangler.jobs.jsonc` and `apps/api/data-fixes/**`.

**Choice.** The implementer merges any pull request into `main`, the guarded paths included, when D-066's conditions and all of these hold:

1. CI is green, and the independent Opus review approved it.
2. The maintainer has approved every new screen and its wording.
3. Any setup it needs from the maintainer is done.
4. The staging deploy and smoke test of the previous merge passed. After a failed one the implementer asks first, even to merge the repair.

**Still the maintainer's decision, asked first:** anything that weakens a security control or changes who can approve production; cost; stored data and retention; authentication; and every other T3 item (D-066). Loosening `workflow-policy.ts` counts as weakening a security control. Where a runbook says to merge nothing, that wins.

**Unchanged:** only the maintainer approves a production deployment, creates or holds Cloudflare tokens, and changes Cloudflare settings. The implementer gets no Cloudflare token: R2's permission for bucket rules also creates and deletes buckets, reads their objects and removes locks, across the account.

**Trade-off.** Code that runs next to the staging token can now reach `main` without the maintainer seeing it first; the control is the review. The workflow policy (D-105) catches drift, but the same review guards it. The same code runs next to the production token, so before each production approval the implementer lists every change to the guarded paths since the last production deploy.

**Residual.** The implementer works with the maintainer's own GitHub login, so its limits are procedural. A separate GitHub identity for the implementer, limited to this repository, would enforce them. It is proposed before go-live (T0.8f), and not decided.

**Revert:** restore D-104 answer 18, and every place that names this entry.

## D-113: Dependabot may author a squash merge on `main` (T3, approved by the maintainer on 2026-12-25; amends D-052 and D-056)

**Context.** D-056 assumed that a squash merge replaces Dependabot with the merging maintainer as the author. The first Dependabot pull request that was actually merged (#40) showed that GitHub keeps Dependabot as the author. Its pull request passed, because that check covers only the pull request's own commits, but the check of `main` failed on the merged commit. It covers the whole history, so it would fail on every later run, and nothing could be deployed.

A second check would have failed next. GitHub copies Dependabot's sign-off line, with GitHub's own support address, into the merged message, and the check of messages pushed to `main` refuses every address it does not know (D-043). The pull request's check cannot see that line, because it is not in the body. The commit cannot be removed: `main` allows no force push.

**Choice.** On commits reachable from `main`, the identity check also accepts the exact pair that D-056 accepts in a pull request: Dependabot's noreply address as the author, and GitHub's web-flow address as the committer. Any other author, and the same author with any other committer, is still refused, and so is the pair on any other branch in the local check.

The check of messages pushed to `main` ignores exactly one line, `Signed-off-by: dependabot[bot]` with that support address. The same address on any other line, and any other address, is still refused.

**Why it is safe.** Both checks keep personal data out of a public history (D-043, D-051), and these addresses belong to a bot and to GitHub. The author was never proof of origin (D-056): only the ruleset on `main` decides what gets merged.

**Alternatives.** Accept only the one existing commit, and re-create each later update as the maintainer's own pull request: stricter, but manual work for every update, with no gain in privacy.

**Revert:** remove `withoutDependabotSignOff` and the `main` case from `identityProblems`, and list the existing commits as exceptions.

## D-114: A sign-in opens only against the current password (T3, approved by the maintainer on 2026-12-25; extends D-096)

Checking a password takes tens of milliseconds, and the account can change meanwhile. D-096 covers a password change that races a revocation; this covers a sign-in.

- **Rule.** What a correct password opens, a session or an admin's second-factor step, is written only while the account is active and its stored hash is still the one that was checked. The condition is part of the insert itself, so nothing can change in between.
- **Otherwise** nothing opens, and the answer is the existing `service_busy` (503, "try again"), as when the MFA state changes under a login. Trying again reads the new state.
- **Already covered:** proving the password again inside a session, and changing it, both need the old session to exist still, and a password change ends every other session.
- **No schema change,** and no extra query: the condition reads one row by primary key inside the same batch.

**Revert:** drop the condition from `insertSession` and `openPending`.

## D-115: The bare-deploy proof runs offline (T3, approved by the maintainer on 2026-12-28; amends D-093 and D-105)

**Context.** The staging proofs ran a real `wrangler deploy` without `--env`, to show that it is refused. wrangler does refuse it, because the top-level Worker lacks its required secrets, but only after it has opened an asset upload session under the top-level name. After the first complete run, a top-level `dar-alwaqar-api` existed that the check after the last staging deploy had not found. The proof is its most likely cause; this is not proven.

**Choice.** `pnpm check` runs the same command and configuration with a stub script and asset (`pnpm bare-deploy`), with the deploy jobs' own wrangler, against a stub of the Cloudflare API on this computer, with a made-up token and account. It passes only on wrangler's own refusal, a failing exit and exactly the three recorded requests, so a wrangler that uploads something, or changes the order, fails before it is merged. The step leaves `staging-proofs`, and the workflow policy no longer allows a deploy without `--env` in any token job.

**What it shows.** A deploy without `--env` by mistake uploads no code, but it can leave an empty Worker behind. The check after every staging deploy finds it; one left by hand is found only at the next staging deploy.

**Not covered.** `wrangler.jobs.jsonc` has no required secret, so a deploy of `dar-alwaqar-jobs` without `--env` would not be refused. The workflow policy allows no such command, and the check after every staging deploy looks for that name too. This is accepted for now.

**Alternative.** Keep the proof on the real account without the assets: it would test a configuration we do not deploy, and would go on towards a real upload if a top-level Worker existed.

**Revert:** restore the two steps, their policy entry and `proof-bare`, and remove `pnpm bare-deploy`.

## D-116: A shorter path to production (T3, approved by the maintainer on 2026-12-28; amends D-015, D-027, D-063, D-066, D-101, D-104 answer 14, D-112 and the ROADMAP order)

**Why.** Waiting, for answers and for outside setup, took much of Phase 0's four weeks. The tests, the independent review of every pull request and every security control in the app stay. What is reduced is listed below.

**Release order.** The first real use comes after Phase 3: people, sections, attendance, evaluations, and the parent's screens with notifications. Exams, certificates, reports and broadcasts (Phases 4 and 5) follow as updates. The student's screens and accounts also follow. The full WSTG assessment, the ASVS L2 review, the performance pass on real devices and the launch checklist all come **before** the first real person. One section uses it for about a week, then everyone. The data-protection gate (D-067) is unchanged; its list of data and its retention answers are sought before the package below is approved.

**How the work runs.**

1. **One approval package** for Phases 1 to 3: tables, rules, threats, acceptance criteria, tests, every screen with its wording, and every question. An Opus reviewer reviews it first. It replaces the separate ticket plans; a ticket that must deviate is T3 again, and its plan is reviewed.
2. **Still one pull request per ticket,** each with its own independent review, while the next one is built. At most about 1,500 lines without tests and generated files. Accounts, guardian links, admins, teacher access and corrections, parent access, and push are always on their own.
3. **The implementer starts the existing staging workflows** (proofs, data fixes, migrations, restores) and deletes no resource. This is a standing approval for staging's synthetic data only. The account holder's steps stay theirs, and production is unchanged. **Before real data, the implementer has its own GitHub identity,** so that GitHub enforces the limit (D-112, which left it open).
4. **Routine dependency updates are merged about monthly;** security updates at once. Major versions, wrangler, and sign-in or encryption libraries stay in their own pull requests. One round comes just before the WSTG assessment.

**The restore drills run once, on the final tables (amends D-104 answer 14),** after the assessment's fixes and before real data. Migrations no longer wait for them. An early check comes first: one real backup is opened with its private key, and a data fix that fails is shown to leave nothing behind. If a later migration changes a table before launch, the import drill is repeated.

**Production runs on synthetic data for at least three nights** before the first real person: backups, the audit digest, alerts and the uptime check.

**Product and technical choices:**

- **Notifications (amends D-027):** the outbox stays, and sending still starts at once. The five-minute job, not Cloudflare Queues, repeats what failed. Each row is claimed before sending; batches, retries and age are bounded. The CPU for a whole section is measured. Reconsidered before broadcasts and certificates.
- **Corrections:** a teacher may correct a record for 48 hours. A fixed rule, not a setting.
- **Admin screens** use one layout on phones and laptops at first.
- **Screen readers (amends D-063 and D-101):** TalkBack and VoiceOver are run by hand before launch on sign-in with the password change, the teacher's attendance, and the parent's history and inbox; on the other screens within a month after. The automated audit still covers every screen.
- **Security testing after launch (amends D-015):** before each release that adds a feature, everything it changes is tested, and access control, sessions, injection, headers and configuration across the app. A full WSTG assessment is done yearly, and after any change to sign-in or the platform. It replaces the second full assessment of Phase 5. No release goes out with an open high or critical finding, and fixes are retested.

**Refused:** launching with one admin, launching without push, and skipping the week with one section.

**Revert:** any point reverts alone. Restoring Queues means one more resource per environment.

## D-117: One string catalogue per part that loads on its own (T2; amends D-100)

**Why.** Every string sat in the entry, so a parent downloaded the admin's wording too. The admin screens of Phase 1 alone would have broken the parents' 100 KB budget.

- **The rule:** `platform/i18n/strings.ts` holds what every role loads. A part of the app that loads on its own keeps its wording in its own `strings.ts`: `roles/admin/strings.ts` and `roles/admin/sign-in/strings.ts` today.
- **Still one kind of place:** the web source rules (`pnpm hygiene`) refuse Arabic text in code outside a `strings.ts`. Comments may quote it; tests may use it.
- **Still one rule set:** `testing/catalogues.node.test.ts` holds every catalogue to Western digits and no Latin text but product names. It fails if a `strings.ts` in the source is missing from its list.
- **The end-to-end tests** may read the shared catalogue and those under `roles/` and, since D-135, `features/<name>/strings.ts` (D-138: also of a part of it), and no other source file.
- **Measured (gzip):** the entry goes from 89.0 to 86.0 KB, each other role from 93.3 to 90.3 KB, the admin from 97.3 to 96.0 KB.

**Revert:** move the texts back into the shared catalogue.

## D-118: The admin's screens read through TanStack Query (T1.0; approved by the maintainer on 2026-12-29; amends D-100)

**Why.** The admin screens of Phase 1 share lists, reload them after a change and page through them. Writing that by hand per screen repeats the same mistakes.

- **Where:** `roles/admin/queries.tsx` only, in the admin's own chunks. The budget check refuses the library in any other chunk, so no other role downloads it.
- **How:** a read happens when a screen asks for it. No retry, no polling, no read on focus or reconnect. Nothing outlives the last screen that shows it (`gcTime: 0`; the layout itself, for the admins and the notices), and each layout has its own client, so no personal data stays in memory after sign-out or a change of role.
- **Measured (gzip):** the admin's first load goes from 96.0 to about 106 KB; the cap is 150 KB. The other roles do not change.

**Alternative.** Load it with the first list page: it saves the download only for an admin who opens no list.

**Revert:** `useRead` is the only caller; its earlier hand-written version replaces it.

## D-119: The approval package for Phases 1 to 3 (T3, approved by the maintainer on 2026-12-29; applies D-116; amends D-064, D-069, D-078, D-089 and D-108)

The maintainer approved the tables, the rules, the tickets and the 55 screens with their wording. A ticket records its own details as it is built; what follows is what binds them all.

**How the center works**

1. **Grades** are four words: ممتاز، جيد جدًا، جيد، يحتاج متابعة. They are stored as 4 to 1.
2. **A teacher's window** runs from the start of a class until 48 hours after its end, for recording, correcting and marking it "not held". After that only an admin can. An admin may undo "not held".
3. **Late entry:** an enrolment may start up to 30 days back, and an admin may fill in the missed days. A transfer or an ending is refused on or before a day with attendance for that student, so after today's class it starts tomorrow.
4. **Exams, reports and announcements** leave the admin's navigation until they are built.
5. **Student accounts** come after the first release (D-116). A student is a person without an account.

**What parents see and receive**

6. **Push at once** for absent, late, excused and any corrected status; one push 10 to 15 minutes after the first evaluation is saved, covering every save until then; a later change sends another. Present is shown in the app only, and so is anything entered or corrected more than 48 hours after the class.
7. **The lock screen shows one fixed text,** never a child's name. The push has no content, so nothing about a child passes through a push service.
8. **No message for a cancelled class or a closure** at first; the app shows the next class.
9. **A newly linked parent sees the child's whole history,** the notes included.

**Privacy and safety**

10. **Notes and assignments are encrypted in the application** (AES-256-GCM, a key ring per environment). Losing the key loses the texts, in every backup too. It does not protect against a compromised Worker. The key will have a second, sealed copy with the center director.
11. **Who reads them:** the section's teachers, admins and the child's current guardians. The audit log keeps who saved one, never the text.
12. **Linking parents while creating a student** does not ask for the password again; the confirmation names the child and every parent, and each link has its own audit entry. The write itself checks each parent's active account and role, and a repeated request never adds or changes links. Linking to an existing student still asks.
13. **After a restore,** access taken away since is taken away again before the service opens, and an account whose password was changed or reset since is disabled until an admin issues a new slip. Admins who changed their own password are not disabled: the sign-in reset covers them. The last active admin is never disabled. This needs the old database to be readable. After an import from a backup file, the in-app notices are empty.

**Data and technique**

14. **Eleven tables** for Phases 2 and 3: closures, class sessions, attendance, evaluations, assignments, notifications, push subscriptions, the push outbox, access requests, notice receipts and guardian consents. The push tables are final only after the test on real phones. Notifications are kept 6 months; the other periods wait for the data-protection gate, and so does any real person's data (D-067).
15. **The backup gets a multi-part format** before the first attendance table: today's single file would be too large after some months.
16. **The API bundle may grow to 275 KB gzip** instead of 200 (amends D-078), if the start-up time measured on staging grows by at most 10%, comparing the median of the last five deploys on both sides. At 270 KB the work stops and the maintainer decides. The jobs Worker keeps 200 KB.
17. **Erasing a student who has attendance that day** ends the enrolment on the next day. Anonymising keeps attendance and grades without a name and removes the notes.
18. **Push goes only to Apple, Google and Mozilla.** Edge on Windows gets none.

**Order:** T1.0, T1.1, T1.3a, T1.3b, T1.3c, T1.2, T1.4, T2.0, T2.0b, T2.1, T1.5, T2.2, T2.3, T2.3b, T2.4, T3.1 to T3.5.

**Not in the package:** the privacy notice, the consent and the retention periods. They wait for the data-protection gate.

**Revert:** each point reverts with its ticket. Until real data exists, a table can still change, through a new migration and the usual T3 approval.

## D-120: Patterns for the admin's writes (T1.1; T2; applies D-119, amends D-108)

- **A version on editable data.** The request names the version it was made from. An older one answers 409 with the new code `stale_version`, and nothing is written.
- **The conditions live in the write.** The audit entry's subject is a subselect that yields the ID only while the version is unchanged and the caller is still an active admin with the same live session (`liveAdmin`, from the accounts module). Otherwise it is NULL and the whole batch rolls back, as in the peer reset (D-096). A caller revoked meanwhile gets 401.
- **Saving what is already stored** writes nothing and notifies nobody.
- **The settings are an audit subject** with one fixed ID, like the system's components (D-109). The entry `settings.updated` names the changed fields, never their values.
- **The settings row** is created by the first save, not by the migration, so a restore never meets a row it did not bring. The approved plan said "exactly one row"; this is "at most one", and the API answers the same.
- **New tables in a backup** keep format version 1. The importer knows from a backup's own migrations which tables it must hold, so a backup made before a table existed still imports. A backup taken between a migration and the deploy lacks the new table: the importer names it and asks for a separate typed confirmation. A file that lacks any table of the first export is refused.

**Revert:** each point reverts alone; the version column stays.

## D-121: People and accounts, the columns (T1.3a; applies D-119, amends D-073, D-103, D-108)

- **A temporary password runs out.** `accounts.temporary_password_expires_at` counts only while the password change is owed, so a stale date never locks out a password its owner chose. A password change and the break-glass command clear it. Accounts made by the maintenance commands have none.
- **Where it is enforced.** At sign-in, after the password was checked: 403 with the new code `temporary_password_expired`, so only someone who knows the password learns it. And at every request: a session such a password opened ends with it, so it cannot change the password either, and so does an admin's second-factor step, so no factor is enrolled on an account nobody can open.
- **The search key** is a computed column, never stored, so the name exists once and erasing it empties the key. The code folds what an admin types in the same way, and a test compares both over the Arabic letters and marks (U+0621 to U+065F, U+066E to U+06D3). Names are stored in one form: NFC, single spaces, and no invisible or direction-changing character.
- **Proof on D1 (as D-095):** the staging fix `0007` builds the same column on a table of its own, checks it and drops the table. It runs before this migration merges.
- **Backups:** people are read column by column, without the computed one. The importer keeps one entry per shape of a table, so a backup made before the new columns still imports into a database at its own migrations. It ignores the computed column in a backup taken between the migration and the deploy.

**Revert:** the columns stay, unused; the checks revert alone.

## D-122: Managing people and accounts (T1.3a; applies D-119, D-120)

- **Where it lives.** The accounts module owns the endpoints, because every change is guarded by the account's roles; `people` stays without routes and hands over its statements and conditions.
- **Creating** a teacher or a parent writes the person, the account, the roles and the audit entry in one batch. The browser picks the random person ID, so a repeated request answers 409 `already_exists` and never a second slip; the admin then resets the password to get one. The student and admin roles are refused.
- **The temporary password** is made by the server, three groups of four small letters and digits without look-alikes (about 59 random bits), returned once with `no-store`, and runs out after 14 days (D-121).
- **A reset** ends every session and the delay after wrong passwords, and keeps the 24-hour alert window. Of two resets at once the second answers 409, so no admin holds a slip that does not work. **Disabling and enabling** both end every session. **The last role** of an account stays: 409 `last_role`.
- **An admin's account** is out of reach for a reset, disabling and enabling: 404, as for nobody. Its other roles and its name can change; each is a notice to every admin (`admin.roles_changed`, `admin.renamed`), and the name asks for a recent password. Its gender does not change here.
- **Every condition is in the batch** (D-120): the caller is still an admin with a live session, and the target is, or is not, an admin as when it was read. When a condition fails, the state is read once more, so the answer and the audit action match what is true now.
- **Password re-entry** (five minutes) comes before a reset, disabling, enabling and a role change. Creating an account and correcting a teacher's or a parent's name need none, as approved.
- **Students** (migration 0011) are a row in `students` next to the person, without an account (D-116). The people module owns the table, so every later table about a child can refer to it; the new `enrollment` module owns the endpoint, because T1.3b and T1.4 add the parents and the section to the same batch. Anonymising keeps the row, which holds an ID and a time; a hard delete removes it.

**Revert:** each endpoint reverts alone; the audit actions stay, because entries name them.

## D-123: The admins' lists (T1.3a; applies D-103, D-119)

- **A module of its own, `directory`,** holds every list and the person page. It only reads, through the other modules' entry points, so no lower module depends on a higher one for a list.
- **Two steps.** The module that knows who belongs to a list gives the IDs; `people` gets them as one JSON value and returns 50 names sorted by the folded name, with the total, in one statement. A list costs two reads after the session's, whatever its size.
- **The search** is a POST that only reads, because a typed name must not appear in an address or its logs. The text is cleaned of invisible marks and extra spaces and folded like the stored key; it is matched as plain text, so `%` and `_` mean themselves.
- **"Awaiting a first sign-in"** is an active account that still owes the change of a temporary password. It is true again after a reset, which is what an admin wants to see.
- **An admin's login code** is never shown, not even on that person's page.

**Revert:** the module is removed from the registry; nothing else uses it.

## D-124: A role's own calls and pages (T1.3a; T2; applies D-062, D-100, D-117)

- **`Api.request`** sends one call of the contract through the wrapper: same origin, uncached, the timeout, typed failures and the session signal. A role's screens name their paths in their own folder (`roles/admin/people/people-api.ts`), so an admin call no longer adds to every role's first load. The calls already in `client.ts` stay until they are next touched.
- **Addresses below a destination** (`nested`): `/people/<id>` keeps the tab marked, and the page shows its own heading, which takes the focus. Any other unknown address still goes to the role's home.
- **A real page replaces the empty state** of its destination.
- **The admin has four destinations.** Exams, reports and announcements join when they are built (D-119).
- **Lists** read page by page (`usePagedRead`): old rows stay while a search changes, never while the list does. The search, the list and the filter live in memory, never in an address or in storage.

**Revert:** the calls move back into `client.ts`; the rest is the pages themselves.

## D-125: Login slips in the browser (T1.3a; T2; applies D-117, D-124)

A temporary password reaches the browser once and the server keeps only its hash, so a slip lost before printing costs a new password.

- **Where slips live:** a store in the admin's shell (`roles/admin/slips.ts`), in memory only: never in the query cache, an address or storage. A printed one goes as soon as the admin opens another page, so no password comes back on screen; an unprinted one waits behind the list's link. All go when the admin leaves without printing, signs out or the session ends.
- **One address, `/people/new`,** for the choice, the form and the slips, so no step inside is a navigation and the address names nobody. Opened alone, it asks whom to add.
- **Every way out asks first** (`slip-guard.tsx`), from the same-name question on, so nobody is created after the admin left: links and redirects, Back, sign-out, the role switch, and the browser's own question for a closed tab. While the answer is on its way, links and Back wait for it. Back stays held until the page is left, and whatever leaves takes the held entry's place: taking that entry back would be a navigation of its own, which could undo the one that leaves.
- **A new version of the app waits** (`PwaUpdates.hold`), and so does the reload after a failed download.
- **Printing** takes every slip not yet printed, then all of them again. Only the browser's `afterprint` marks a slip. That event also comes after a cancelled print, so the slips stay available until the admin leaves.
- **A repeated request** keeps the form's own ID, so a lost answer never makes a second person; the form then offers that person's file.

- **A reset** (T1.3a) brings a slip too, from the person's page: it goes through the same store, then opens `/people/new`. The adding screens are loaded before the reset can be sent, so a failed download never leaves a new password without a page to show it.
- **An admin's setup code without a slip** (T1.3c: a promotion, a peer reset) lives in the same store from the request on. The guard shows it above every page, with the person's name, until «تم», so neither Back nor another page can close it unread. A second code waits behind the first.

**Limit:** closing the browser by force, or a crash, still loses an unprinted slip; so does leaving after a cancelled print, which counts as printed. A new password is the way back.

**Revert:** the adding screens go with their folder; `hold` and the null answer of a session action are unused without them.

## D-126: Who is whose parent (T1.3b; applies D-119, D-120, D-123)

A link shows a child's whole record to someone, so a wrong or outdated one is the worst mistake this data can hold.

- **`guardianships`** (migration 0012) belongs to `enrollment`, above `people` and `accounts`. A row exists exactly while the access does; the audit log keeps the history (`guardian.linked`, `guardian.unlinked`, each with both IDs).
- **Conditions in the batch** (D-120): the student was not erased, the parent's account is active and holds the parent role, and the caller is still an admin with a live session. Unlinking needs only the link and the caller, so a link can always be removed, whatever became of the parent's account or of the child.
- **An existing student** is linked and unlinked by `PUT` and `DELETE /api/admin/students/{studentId}/guardians/{guardianId}`, after a recent password. The approved annex names a `POST`; one address per pair makes a repeat harmless, like the roles' addresses (T1).
- **A new student** takes 0 to 4 existing parents without the password (T3, approved): one batch, one entry per link. If one parent cannot be linked, nothing is created. A repeat is refused whatever it names, so it never adds or changes a link.
- **The parent role stays while a child is linked:** 409 `role_in_use`. `accounts` asks through a required port, `RoleUse`, that `app.ts` wires, so it never depends on a higher module; T1.2 answers it for teachers.
- **Erasing** the child or the parent deletes the links, in both modes: a link is an access, not a history.
- **What the lists show:** a parent's children, the students without a parent, and in the same-name warning the children of whoever has that name. The parents' list costs four reads after the session's, whatever its size; the others still cost two.

**Revert:** the endpoints and the port's answer revert alone; the table and the audit actions stay. Erase nobody while a version from before 0012 runs: it does not know the links and would leave them behind.

## D-127: The admins themselves (T1.3c; amends D-098, applies D-116, D-120)

An admin sees and changes everything, so becoming one, and taking over one, are the changes this app guards most.

- **Adding** a new person creates the account, the admin role, a temporary password and one enrolment code (72 hours) in one batch. **Promoting** gives the role and a code to an active account whose owner already chose the password; every session ends. Both leave MFA in `recovering`, so the password alone never enrols. The first-enrolment grant stays with the maintenance commands (D-098).
- **Disabling, enabling and removing** act on another admin, never on oneself (the same 404 as for nobody). The caller is an active admin with a live session inside the batch, so an active admin always remains, also when two act on each other at once. Someone who is only an admin cannot be removed (`last_role`), because an account always has a role; that is no protection, since any admin can first give them another one.
- **Removing deletes the whole second factor** (state, factors, codes and steps). This amends D-098, where only a recovery, a peer reset or break-glass removed factors.
- **A new slip and code** (`admin.reissued`) is the only path in the app that sets the password of someone who is an admin at that moment, so it is closed to anyone who finished enrolling since they were last added. **The audit log decides, not `mfa_state`:** the person has an `admin.added` entry with no later `mfa.enrolled`, `mfa.break_glass` or `mfa.cleared_after_restore`, and MFA is not active. `activated_at` looked like the marker, but break-glass empties it and the sign-in reset after a restore deletes the row; a peer reset after either would then have let one admin take over another. Stricter than the approved plan: after a break-glass or a restore, only the operator hands out an admin's password.
- **Every change** needs a password from the last five minutes and is a notice to every admin: `admin.added`, `admin.reissued`, `admin.removed`, `admin.disabled`, `admin.enabled`. `admin.reissued` was not in the plan (T1).
- **No new problem codes (T1).** The page offers only what is possible, so a refusal means that it was out of date: `stale_version`.
- **Residual, accepted with the plan (Q2):** the admins must trust each other. Whoever adds an admin holds the slip and the code. One admin can also take over another: give them a second role, remove them, promote them again and issue a new slip, or reset the password in between as for any account. One live admin session and that admin's password are enough. The removal, the promotion and the new slip are notices, and the audit log has every step; but the second role and an ordinary password reset are not notices, and the person removed no longer sees any. With two admins, nobody else does.

**Revert:** the endpoints revert alone. The audit actions stay, because entries use them.

## D-128: Sections, schedules and teachers (T1.2; applies D-089, D-116, D-119, D-120, D-126)

- **The module `sections`** owns `sections`, `section_schedule` and `section_teachers` (migration 0013). It is above `people`, `accounts`, `settings` and `audit`, and below `enrollment`, which will put students in a section, and `directory`, which reads the list and the section's page.
- **The version covers the whole section.** A correction, a schedule, archiving, and assigning or removing a teacher each raise `sections.version`, and each checks it inside its batch. So of two admins who save at once the second is told `stale_version`, and archiving ends exactly the assignments it recorded. Erasing a person is the one change that raises no version: it can only take an assignment away, so an archive at that moment records at worst one removal more, by ID.
- **A schedule is replaced as a whole** from a day on. The save deletes the rows that have not started, sets the end of the rows in force to that day (earlier or later than a previous edit had set it), and inserts the new ones. `valid_to` is the first day no longer covered.
- **Overlaps are refused before the write** (409 `schedule_overlap`): a save replaces every later row, so new hours can only overlap each other. **The two triggers are a second line, and no code reads their text (T2, changes the plan).** The plan had the Worker recognise the trigger's message, proven on staging's D1 before the merge. Nothing depends on that text now: an overlap that ever reached a trigger would be a 500 and write nothing.
- **One teacher in two sections at one time** is a warning (Q9). The save answers 200 with `saved: false` and the clashes, and is sent again with `acceptClashes`. It is read outside the batch: it is advice, and two admins at the same moment may both miss it (T1).
- **Assigning and removing** follow D-126: an active account with the teacher role, and the caller's live session, inside the batch; `PUT` and `DELETE` on one address per pair; 409 `role_in_use` while the person teaches, through the same port. **Assigning asks for a password from the last five minutes (T3, approved 2026-12-30, changes the plan):** it opens a whole section's children to someone, as a parent's link opens one child. Removing only takes access away, and asks for none.
- **Archiving ends the teachers' access at once (T3, approved 2026-12-30: screen 48 said from tomorrow)**, with a `section.teacher_removed` entry for each, because `section_teachers` holds current assignments only. The meetings of that day stay, and from then on only an admin can record them.
- **Days at the center** are `YYYY-MM-DD` text in Asia/Amman, from `centerDate`, `addDays` and `isCalendarDate` in `packages/shared` (T1, pattern): nothing else turns a moment into a day.
- **New problem codes:** `name_taken`, `schedule_overlap`, `teacher_unavailable`.
- **Erasing** a teacher deletes their assignments, in both modes: an assignment is an access, not a history.
- **Archiving is refused while a student is enrolled** (screen 49), since T1.4 (D-129).

**Revert:** the endpoints and the port's answer revert alone; the tables and the audit actions stay. While a version from before 0013 runs, erase nobody (it does not know the assignments, and a hard delete would be refused by them) and take the teacher role from nobody (it would leave the assignment, which opens the section again if the role ever comes back).

## D-129: Enrolment (T1.4; applies D-089, D-116, D-119, D-120, amends D-087)

- **The table `enrollments`** (migration 0014) belongs to the module `enrollment`. Days are `YYYY-MM-DD` at the center (D-128), from `starts_on` up to but not including `ends_on`. A stay whose two days are equal covers none: that is how a mistake of the same day is closed, and no list shows it.
- **A row is only ever ended.** Enrolling, transferring (one batch ends one row and opens the next on the same day) and ending are the three changes. The Worker checks the days inside the batch that writes them (409 `enrollment_overlap`). The database is the second line: one open row per student (a unique index), a trigger against overlapping days, and a trigger that refuses any change but the one that ends an open row. No code reads their text.
- **Two admins at once:** an ended row cannot be ended again (409 `stale_version`), so no version column is needed. The browser makes the ID of each new row, so a repeated request is refused (409 `already_exists`).
- **Which days (Q7a):** enrolling takes today or up to 30 days back. Transferring and ending also take tomorrow, because the screens offer it: "last day today" is `ends_on` tomorrow. They go no further back than 30 days or the row's own first day (T2: Q7a speaks only of a mistake made today, and this lets an admin close a stay of up to 30 days with no days; it then shows in the audit log only). A child whose last day is today can be enrolled again only once tomorrow has come, from any day the stay did not cover; the student's page says so. Until then, only a transfer instead of the ending would have kept them in a section.
- **Archiving a section** is refused (409 `section_in_use`) while a row in it is open, through a port wired in `app.ts`, inside the batch. A row that already has its end does not count, also when its last day is today (T1): otherwise a section emptied today could be archived only tomorrow.
- **A new student** may be put in a section in the same request: all of it is written, or nothing.
- **The audit entries hold the day (T2, amends D-087):** a new builder `detail.day()` takes a real calendar date only, never free text. A start may be up to 30 days before its entry, so without it the log could not show a backdated change, and a restore could not be put right. After a hard delete the log still holds the section IDs and the days under that person's ID, and nothing that names them.
- **Erasing** ends the open enrolment today (on its first day if that is still to come) and keeps the rows, which hold IDs and days; a hard delete removes them. Phase 2 moves the end after the last attendance (T2.1).
- **Due with T2.1:** transferring or ending on or before a day with attendance is refused.
- **New problem codes:** `section_unavailable`, `enrollment_overlap`, `section_in_use`.

**Revert:** the endpoints and the port revert alone; the table and the audit actions stay. While a version from before 0014 runs, archive no section and erase nobody (it does not know the enrolments; a hard delete would be refused by them).

## D-130: A backup that can grow: format version 2, and the operator's side of it (T2.0; applies D-119, amends D-077, D-108, D-109 and D-110)

Format 1 is one file of at most 5 MB before encryption. With attendance and notes it would stop working after 3 to 8 months. Part 1 made the operator's commands read version 2 **before** anything wrote it, so no night makes a backup that nothing can restore. Part 2 is the export, the download and the screen.

**The format, version 2 (T3, approved with the package).** A manifest, `manifest.json`, and encrypted parts, `part-0001.age` and on.

- **A part** is the rows of the tables, one JSON array per line, in the manifest's order of tables. A table may go on in the next part. Each part is encrypted on its own, so the Worker never holds the whole backup.
- **The manifest** holds what version 1's header holds, and each part's name, size, row count and the SHA-256 of its ciphertext. It is written last: **without a manifest there is no backup.**
- **It names its key (T3, approved 2026-12-30).** `recipient` is the fingerprint of the public key: the first 16 hex characters of its SHA-256. After a key rotation it tells which private key opens an old backup, and the commands ask for that one by name. It reveals nothing: the public key is in this repository.
- **The recorded SHA-256 is the manifest's.** It fixes every part, their order and their number.
- **The manifest is not encrypted (T1).** It shows the environment, the time, the migrations and how many rows each table has. It names nobody. The API can so check a backup and its size without a key.

**The commands.**

- `backup:import --file` takes a file of version 1, the archive the app will download, or a folder with the files copied from the bucket. Everything is checked against the recorded hash before the key is asked for: a missing, changed or swapped part, a file more, or a part of another size is refused.
- **Bulk inserts (T1).** One statement writes many rows from one JSON text (`json_each`), each still guarded by its primary key. Remote: 500 KB a request. Local: 40 KB a statement, because the text is written into it.
- **Cloudflare's request limit.** It takes 1,200 requests in five minutes, then blocks the account's API for five. The remote commands leave 300 ms between requests, and after a 429 they wait as long as it asks and send the request again, three times at most. A 429 means that the request was not run.
- **Text with control characters can be restored (T1).** A note may hold a line break. JSON escapes such characters, so they never reach an SQL statement. Only a NUL counts as a value that cannot be restored.
- **`audit:digest` takes `--file` and `--sha256`, and asks for the key itself (T2),** instead of reading what `age -d` prints: version 2 has no single file to pipe. Like the importer, it refuses a backup that is not the recorded one before it asks, asks with hidden input, decrypts in memory and writes nothing to disk. It is the third user of `platform/crypto/age.ts`, through the importer's reader (D-084). It also prints the backup's hash, environment and time, so it doubles as the check that a backup is whole and opens with the key.

**The export (part 2).** Tables are read in pages of 2,000 rows, by primary key, and written as parts of at most 4 MB before encryption, one at a time.

- **Evenness.** The pages come from separate transactions. Before and after, one batch reads for every included table the row count, the sum of the versions and the newest times, and the newest audit ID. Any difference means that something was written meanwhile. A table without a version or a time only ever changes together with an audit entry.
- **Three attempts,** one and two minutes apart, each in a folder of its own. Any failure but a missing key is tried again (T1). What a failed attempt wrote has no manifest, and the bucket deletes it after 40 days.
- **Then the job tells the admins itself,** with the `backup_missing` notice, instead of leaving it to the check that waits 36 hours. One notice a day, whichever of the two writes it. Its text no longer says "a day and a half" (approved 2026-12-30).
- **Version 1 is no longer written.** Its files are still listed and downloaded until the last one expires, 40 days after this deploy. The newest backup is the one with the newest time, of either version.

**The download (part 2).** One uncompressed tar archive of the manifest and the parts, streamed, with its size known before the first byte. Before the audit entry, the API checks the manifest against its recorded hash and that every part it lists is there with its size; otherwise it answers 404. A part that fails during the transfer breaks the transfer off, so it never looks whole. The app waits up to ten minutes for it (T1; three before).

**The jobs Worker's `cpu_ms` is 10,000 (T2, amends D-077; provisional until measured on staging).** D-077's ceiling of 300 protects the routes anyone can call; the jobs Worker answers no request. One attempt over 200,000 rows takes about 1.05 s of CPU in Node, so three take about 3.2 s, and the digest about 1 s more. The API stays under D-077.

**Known limit:** the nightly audit digest still reads the whole log at once (D-109). It warns from 30,000 rows, which the plan's estimate puts in the second year, and must be paged before 100,000. It runs after the backup, so it cannot stop one.

**Measured on 2026-12-30,** on a developer's computer against SQLite. The export of 200,000 rows with 300-character notes (60 MB, 16 parts) took 115 reads and at most 90 MB of memory above the start, SQLite's own rows included; it also ran with the heap held at 100 MB. The same rows are parsed, imported and compared in about 3 seconds and 248 requests, so about a minute and a quarter at the remote pace plus the database's own time. The recovery time is 4 hours. **Not proven on Cloudflare yet:** the restore drill does that (D-116). It is not tried on staging with this many rows, because the audit log cannot be emptied again.

**Revert:** revert part 2 and deploy: the export writes version 1 again, which fails above 5 MB. Keep part 1 as long as a backup of version 2 exists. An API from before part 2, for example after a rollback, sees only version 1: it reports a missing backup although there is one.

## D-131: Taking access away again after a restore (T2.0b; applies D-119, amends D-104 answer 14, D-107 and D-110)

- **Status:** accepted (approved in the package, D-119).
- **Context:** a restore brings back every link, role, account and password that was taken away since. An unlinked parent would see the child again, and a leaked password would work again. Until now, admins repeated those changes by hand after opening.
- **Two commands of the account holder.** `access:save` runs while the service is closed and the old database still answers. `access:reapply` runs after `erasures:reconcile` and before the sign-in reset. The Worker's job `restore.access` carries the list out, only while closed.
- **No restore point is typed (T1).** `access:save` copies every entry about access, and `access:reapply` takes those the restored log no longer holds. Entries are compared whole, not by ID, because the restored log uses the lost IDs again. The copy also holds the newest entry of any action: if the database still has it, the copy may have been made after the restore, and the command stops unless a phrase is typed.
- **The final state decides,** per link, assignment, role, account status and password, by audit ID. The commands only take away. Whatever was given since stays on the runbook's manual list.
- **Replaced passwords:** the account is disabled, and its stored password is also marked as an expired temporary one (T1), so enabling the account does not bring the old password back. An **active** admin keeps the old password, because it gives no session without a second factor, which the sign-in reset removes. It works again once they enrol, so the command names them and the runbook has them change it at once. A disabled admin's password is refused like any other's: they may get another role before being enabled. Roles go first, so an account whose only role was admin is disabled by then.
- **An only role** cannot be taken (an account keeps one), so the account is disabled instead (T1).
- **The last active admin is never taken away.** The condition is inside the change's own batch, and the command names the person and does not end well.
- **Separate functions, not optional callers.** The admins' changes require a caller with a live session. The job has none, so `accounts`, `sections` and `enrollment` export narrow functions that only take away, instead of making that condition optional. The entries use the existing actions, with no actor.
- **One statement stores the list** (table `access_requests`, migration 0015), so the Worker never sees part of it. At most 500 changes; a longer list means stop and ask. A list unfinished after an hour expires, and rows go after a day.
- **Every audit action is classified** as giving or taking access, or neither: a test fails for a new one until someone decides.
- **Residual:** a lost database leaves no copy, so only the admins' memory remains. A backup taken before migration 0015 is brought up to date by `migrate` first. Transfers and endings stay on the manual list, as approved: until they are entered again, a former section's teacher sees the student. Archiving needs nothing of its own, because it records each teacher's removal.
- **Revert:** revert the pull request and deploy. The table `access_requests` may stay, empty: nothing else reads it. After a restore, admins then repeat every change by hand, as before.

## D-132: The calendar (T2.1; applies D-119)

- **Status:** accepted (approved in the package, D-119).
- **Sessions are derived.** One function, `sessionsOf` in the `calendar` module, turns a section's schedule, the closures and the stored rows into its sessions. Attendance, the home page and the missing list all use it. A property test compares it with a naive model over 300 random calendars.
- **A row speaks for its day and its start time (T1).** A new schedule is compared with the whole timetable it replaces, from the first day that changes. In the same batch it removes the rows it makes meaningless, never one with attendance: sessions whose time is gone, and cancelled extra sessions whose time it takes. So no old cancellation comes back later.
- **A section's version is the lock (T1).** Every change of one session checks the version it read and moves it. So the schedule cannot move under the change, and a schedule edit that did not see it is refused.
- **A cancelled session keeps its time (T1):** no extra session can take it, so undoing the cancellation stays possible. Once a new schedule has dropped that time, an extra session may take it.
- **Limits (T1):** a closure or an extra session may be entered 30 days late and a year ahead; a closure lasts 120 days at most, so a mistyped year is refused.
- **A new schedule** is refused over an extra session. The cancelled sessions it makes void are named first, with what takes their place, and saved once the admin accepts. One under a closure is removed without being named, because that day had no session to lose; if the closure goes later, the day has the new schedule's sessions.
- **A closure over attendance** answers with the first such day and saves nothing (T1): the screen names it.
- **Archiving a section** drops its extra sessions from the next day on. Its past sessions stay, and none can be cancelled or restored any more (T1; changed by D-135).
- **The section's page lists** its extra and cancelled sessions from today on, with cancel and undo (T2.1 screens, approved by the maintainer): without it, a wrong extra session could not be taken back before the page of previous sessions (T2.3). Until then the screen only offers days from today on, although the server takes 30 days back (T1).
- **An extra session under a closure** is hidden with the day, and still refuses new times that meet it: the closure may go, and the session would come back. The refusal says to remove the closure first (T1).
- **Audit:** `closure.created`, `closure.removed`, `class_session.added`, `class_session.cancelled` and `class_session.restored`, about the closure or the section, with the days. The plan called the last three `session.…`, which already means a sign-in session (T1).
- **Later:** a teacher cancelling their own session comes with the teacher's pages (T2.2), because teacher access is always reviewed alone. The refusal of a transfer or an ending on or before a day with attendance, and the later end of an erased student's enrolment, come with the attendance table (T2.2), not with T2.1 as D-129 says: until then no such day exists.
- **Revert:** revert the pull request and deploy. The two tables stay and are ignored; backups taken meanwhile hold them, so keep the importer's part.

## D-133: The admin's home (T1.5; applies D-119)

- **Status:** accepted (approved in the package, D-119).
- **One request,** `GET /api/admin/home`, in `directory`: eleven reads in two rounds, whatever the center's size. It names today's teachers, and no student or parent.
- **Every student is in one of two groups (T1):** in a section today or from tomorrow, or in none. The second is the filter of the students' list, so the number and the list it opens agree.
- **Parents and teachers count as in their lists (T1),** disabled accounts included. Someone erased is counted nowhere.
- **Today's sessions come from the calendar's own rule** (`sessionsOn`, D-132): `readDayAtCenter` gives them for every section with two reads.
- **The page is in the layout's own chunk (T1),** not a lazy one: it is the first page an admin sees, and a chunk of its own would load before the request could start.
- **The home opens the students in no section** through the layout's memory, never the address, as every choice of the people's lists.
- **Missing attendance** joins it with T2.3. The state of each session's attendance, and how many were absent, come from the API with T2.2.
- **The response time with 300 synthetic students on staging** is measured in the performance pass before the pilot, not with the ticket (maintainer, 2027-01-01).

## D-134: The teacher's sessions and attendance (T2.2; applies D-119)

- **Status:** accepted (approved in the package, D-119).
- **A module `attendance`,** above `calendar` and `enrollment`, below `directory`. The calendar still writes every row of `class_sessions`: it hands over the conditions and the statement that submit a session. Enrolment asks back through a port (`AttendanceUse`), as sections ask enrolment.
- **Every teacher access starts from `section_teachers`.** A session of another section, one that does not exist and one under a closure give the same 404. The write checks the assignment, the live session, the account and the role again in its batch.
- **A session's address** is its section, day and start: `/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}`. The plan wrote `/api/teacher/sessions`; this is the name the admin's routes already use (T1).
- **The teacher sends the exceptions and the hash of the list they saw.** Everyone else is stored as present, one row each. The batch compares the whole list with who is in the section that day and not erased, so nobody is marked unseen.
- **The time is read once per request (T2, the reviewer agreed),** from the Worker's clock, and checked before the batch, not in the write statement as planned: the statement would compare the same two values. The hours it is compared with cannot move in between: the batch checks the section's version.
- **Both reads carry the server's time,** so a phone with a wrong clock shows the right state.
- **A repeated request** with the same list and result is answered as the first, also after the 48 hours. Any other result gets `session_submitted`.
- **The write's response time** (at most 250 ms for 95 of 100) is not measured yet: about ten reads and one batch. It joins the performance pass before the pilot if the maintainer agrees.
- **Submitting does not move the section's version (T1),** unlike the other changes of a session (D-132): schedule edits start tomorrow, and a closure, a cancellation and an ending each look at the attendance itself. Otherwise an admin editing the section would be refused because a class took place.
- **No names without a reason (T1):** the list is given only from the start until 48 hours after the end. Once submitted, the session stays readable, without a time limit, for whoever teaches the section now.
- **A session with nobody in the section** asks for no attendance, and takes none.
- **Leaving a section:** a transfer or an ending is refused on or before a day with attendance (`attendance_recorded`). An erased student who was marked today leaves tomorrow, so their row stays inside the enrolment and the backup can be imported.
- **Audit:** `attendance.submitted`, about the section, with the day and the start. Who was absent is not copied.
- **The screens (T1).** What admins and teachers both use moved out of `roles/admin/`: page headings, failure messages, lazy pages and sheets to `features/shell/`, days and times in words to `platform/i18n/days.ts`.
  - The teacher's reads use a small hook of their own (`roles/teacher/read.ts`); TanStack Query stays with the admin (D-118), since the teacher's first load has 100 KB.
  - The home is the list. A session's page (`/sessions/...`) and the questions are separate chunks, each asked for one step early, so a connection lost later does not take them away.
  - Choices live in memory only. Every way out of an unsent list asks first, as with the login slips (D-125). While a sending waits for its answer the choices are fixed, and links and a sign-out wait too.
  - After a failed sending, the same choices go out with one tap. After a changed list the page names who joined and left, keeps the other choices and asks for a new confirmation, which names whoever joined again. Every answer takes the focus and comes into view.
  - A lost answer may hide a saved list, so the texts say that the sending was not confirmed, and that the attendance "is already recorded", without saying by whom.
- **Revert:** revert the pull request and deploy. The table stays and is ignored; backups taken meanwhile hold it, so keep the importer's part. While a version from before 0017 runs, end or transfer no enrolment and erase nobody: it does not look at the attendance, and its backups hold none.

## D-135: Corrections and missing attendance (T2.3; applies D-119)

- **Status:** accepted (approved in the package, D-119).
- **One way in for both roles.** Reading, submitting and correcting a session are the same code for a teacher and an admin. What differs is one small policy (`service/actor.ts`): who may open the section, until when, and who may complete a list. The admin's addresses are the teacher's under `/api/admin/class-sessions`.
- **A correction names the version it was made from.** The batch writes only if the status is still that one, so `from` in the audit entry is true, and two corrections at once never overwrite each other. A repeated request is answered as the first, also after the 48 hours, and writes no second entry.
- **The teacher until 48 hours after the class, an admin without a limit.** At exactly 48 hours the teacher is refused. The time is checked just before the write, not in its statement (T2, with the reviewer's concurrence): a submitted session keeps its own hours and stays submitted, so its end cannot move in between.
- **Only an admin sees and adds a status that is missing,** for a student whose enrolment was entered after the attendance was sent. The batch checks that the student was in the section that day and was not erased.
- **Audit:** `attendance.corrected`, about the student, with the section, the day, the start, and the status before (`none` when it was added) and after.
- **Missing attendance is derived, never stored.** A session is missing from two hours after its end when nobody sent its attendance and somebody was in the section, or when a student on its list has no status. The list holds the last 14 days; older ones are counted, and the latest 100 of them are listed on request.
- **Its own request (T1),** `GET /api/admin/missing-attendance`, as planned: the home's numbers stay as fast as they are, and the list arrives beside them. It reads the whole history each time, in at most seven reads. Over two synthetic years (12 sections, 300 students, 3,700 sessions) it took 22 to 35 ms in workerd, the database included, against the Worker's 80 ms of CPU. It grows with the history: look at it again in the performance check before the pilot, and when it reaches 50 ms or three years of data.
- **A section's previous sessions (T1):** `GET /api/admin/sections/{sectionId}/past-class-sessions`. The plan's list of addresses left it out, and its approved screen needs it.
- **An archived section's past can be settled (T2; changes D-132):** an admin may still say that one of its classes was not held, or undo that. Otherwise a class nobody held would be missing forever. Nothing is added to an archived section.
- **The home's answer carries the server's time (T1),** as the teacher's lists do.
- **The teacher's list (T1)** also names the earlier sessions that were sent and can still be corrected.
- **One attendance page for both roles (T1):** it lives in `features/attendance`, with its questions, its strings and the guard against losing choices that were not sent. Only the teacher's and the admin's folders may import it, which `pnpm architecture` checks. It loads when a session is opened.
- **The admin's screens:** the home lists what is missing beside its numbers; a section has its previous sessions at `/sections/:id/sessions`, and one session below that address. There an admin takes, completes or corrects the attendance, or says that nobody held the class. An extra session can again be dated up to 30 days back.
- **«لم تُعقد» also for a session of today (approved by the maintainer, 2027-01-01),** from its start on, as the server already allows (D-119). T2.2 offered it only for earlier days.
- **The speed of sending the attendance** (write p95 under 250 ms) is measured in the performance check before the pilot, with the home's (approved by the maintainer, 2027-01-01).
- **A status that changed meanwhile** is announced without saying by whom: it may be the same account, when the first answer was lost. A student who is no longer on the list is named as the reason why nothing was saved.
- **The end-to-end tests may read a feature's catalogue** (`features/<name>/strings.ts`), and still no other file of it (T2, amends D-117): the attendance texts moved there with the page that two roles share.
- **Back from a list that was not sent** leads to the page it was opened from.
- **Revert:** revert the pull request and deploy. There is no migration.

## D-136: Secrets that come after an environment's set-up (T2.3b; applies D-119, adds to D-105)

- **Status:** accepted (approved in the package, D-119).
- **`deploy:secrets --only <name>`** adds one secret to an environment in use. It refuses a name that exists and changes nothing else. A plain second run stays refused, because it would replace the MFA keys.
- **`NOTES_KEYS`** is a key ring of its own, like the MFA rings (D-098): AES-256-GCM, 32 random bytes, the first ID is `n1`. Its runbook is `docs/operations/notes-keys.md`.
- **`VAPID_PRIVATE_KEY`** is the private half of a P-256 key pair in base64url (RFC 8292). The public half is printed, because the configuration needs it, and kept in the same password-manager entry. Both are made in one sitting, so the account holder is asked once.
- **An unconfirmed set is not a failed one:** GitHub may have stored the value before the answer was lost, and never shows it again. So the entry stays until the account holder has seen that the secret is not there.
- **Each becomes required with the ticket that uses it:** `NOTES_KEYS` since T2.4 (D-137), the other with T3.2. Until then a deploy works without it.
- **The job that moves old rows to a new key comes with the tables of the notes (T2.4), not here (T2):** there is nothing to move before, and nothing to test it on.
- **Revert:** revert the pull request. Secrets that were set stay unused until the account holder deletes them.

## D-137: The daily evaluation and the next assignment (T2.4; applies D-119, D-136)

- **Status:** accepted (approved in the package, D-119).
- **A module `evaluation`,** above `attendance`. Attendance asks back through a port (`EvaluationUse`): who was evaluated, and what has to go before a student is marked absent.
- **An evaluation belongs to a status.** Its row refers to the attendance row, and the database refuses it for anyone but a present or late student, from both sides.
- **Marking an evaluated student absent or excused** answers `evaluation_exists` until the request names the version of the evaluation that the user saw and agreed to lose (`removesEvaluation`). Then the same batch removes it, with an entry of its own, `evaluation.removed` (T1). One that a colleague saved or changed since is never removed unseen. The list gives each evaluation's version for this.
- **Each grade is optional,** 1 (the best) to 4, and so is the note; one of them is needed. A saved evaluation can be changed, not emptied.
- **A reading address (T2, the reviewer agrees):** `GET .../evaluations/{studentId}` for the teacher too. The plan named only the writing one, and the page cannot open a saved evaluation without it. The session's list says only who was evaluated and at which version, never a grade or a text.
- **The texts are sealed in the Worker** with the ring `NOTES_KEYS`. The additional data names the table and the row, and for an assignment its own ID, so a text put beside another student, session or assignment does not open. Nothing about a text is logged or audited.
- **A text that cannot be read** (its key is missing, or the row was altered) is shown as not available, and logged as `notes.unreadable` with the key's ID. The rest still opens. Saving that evaluation answers 503 and writes nothing, so a text that its key can bring back is never lost.
- **Texts are kept in one form (T1):** line breaks stay, invisible marks and other control characters go, because phones add them around Arabic. They are removed, not refused as in a name. Visible signs that Unicode counts among them, such as the end of a verse (۝), stay.
- **The assignment belongs to the student, not to the session.** Only a teacher of the section the student is in today sees and replaces it. Whoever taught them before a transfer still evaluates that day's session and no longer sees the assignment. The admin's answer leaves it out, because no screen of theirs shows it (T2, the reviewer agrees: it is less than D-119 allows).
- **An assignment is replaced, not cleared (T2, the reviewer agrees).** The browser names the new one and the one it read, so a repeated request is known and a colleague's is never overwritten. The same name with another text is refused, never answered as saved. The one before is kept.
- **Audit:** `evaluation.saved`, `evaluation.corrected` with the changed fields, `evaluation.removed` and `assignment.replaced`: who, whose and when, never a grade or a text.
- **The time is checked just before the write,** as for a correction (T2, the reviewer agrees; D-135).
- **Erasing:** anonymising removes every note and assignment, and every evaluation that was a note only; the other grades stay without a name. A hard delete removes all of it.
- **Moving texts to a new key** is a job of the API Worker every five minutes, fifty rows of each table at a time (T1). It runs there because the jobs Worker, which writes the backups, never gets this key. Without old rows it reads none. It writes only over the text it read, moves no version, and logs how many are waiting.
- **`NOTES_KEYS` is required from here on:** without it the deploy fails and the Worker does not start. The first set-up of an environment still makes only its three keys, and the notes' key has its own run (D-136).
- **Revert:** revert the pull request and deploy. The two tables stay and are ignored; backups taken meanwhile hold them, so keep the importer's part. While a version from before 0018 runs, erase nobody, because it leaves the texts, and a student who was evaluated cannot be marked absent (`deploy.md` § A production rollback).

## D-138: The evaluation's screens (T2.4; applies D-117, D-137)

- **Status:** accepted. The maintainer approved the states and texts beyond screens 5, 6 and 53 on 2027-01-02 (T3).
- **One page for two roles,** as the attendance (D-135): `features/attendance/evaluation/`, a part of the same screen area with a chunk and a catalogue of its own (T1). The end-to-end tests may read that catalogue too, as they already may under `roles/` (T2, amends D-117). Its address is the session's with the student's ID behind it.
- **A sent session is grouped** by who attended, who has no status and who did not come. The status is still corrected on every row.
- **One button saves both** the evaluation and the next assignment, and sends only what changed. They are two requests at the same time; when one fails, only that one stays typed.
- **What was typed is kept, field by field.** After a refusal the page reads again: a field nobody typed in shows the newer value, and one that was typed in names what is saved now beside it. Saving again is then a knowing choice.
- **Losing an evaluation is agreed to in the correction itself:** the sheet says that it goes, and its button names it. The request carries only the version that was on the page. After `evaluation_exists` the page reads again, and never repeats the agreement by itself.
- **An assignment keeps its ID only while its answer is missing:** after a lost connection the same text is sent again under the same ID. After any answer the next one gets its own, because the server takes an ID once.
- **The limits and the cleaning of the texts** live in `packages/shared`, so the page counts as the server does (T1).
- **The browser keeps none of it:** no autocomplete and no spelling service for the texts, and nothing on the device.
- **Leaving unsaved text asks first,** through the guard of the attendance list, which now takes its words from the page.
- **Revert:** revert the pull request and deploy. What was saved stays, and is shown again when the screens return.

## D-139: The parents' inbox (T3.1; applies D-119)

- **Status:** accepted (approved in the package, D-119). The package wants push to pass on real phones before its tables are final; the maintainer approved on 2027-01-02 that this table goes first (T3).
- **A module `notifications`,** above people, accounts, sections, calendar and enrollment, below attendance and the evaluation. Those two put its statement into their own guarded batch, after the rows it is about, so a notice commits with the change or neither does. Who is told is read inside that statement: the parents linked at that moment, with an active account and the parent role.
- **The outbox moves to T3.2 (T2, the reviewer agrees),** because it belongs to the phones' push addresses. It is then written in the same batch by the caller, which knows what is quiet: a present student, and anything more than 48 hours after the class. So no column is needed for that.
- **A notice refers to the link and to the status it is about,** both with ON DELETE CASCADE (T2, the reviewer agrees). It cannot outlive either, whatever removes them: unlinking, the access job after a restore, an erasure, or an older version of the Worker. So nothing may ever write a status or a link with INSERT OR REPLACE. The erasure still names both people itself.
- **The kinds:** `present`, `late`, `absent`, `excused`, `corrected_` with the new status, and `evaluation`. The package had one `corrected`, and also that a correction names the new status, for which its table has no column (T2, the reviewer agrees). `revision` counts per kind. A status that is given for the first time, later, is no correction. A kind that this version does not know is skipped, so a rollback leaves the inbox readable.
- **A present student is announced too,** in the inbox only. An evaluation that follows is a second notice: both are true, and nothing is taken back.
- **An evaluation is announced ten minutes after its first save,** and once for everything saved until then. A change whose request begins from that moment on is announced again. The next assignment alone announces nothing. Removing the evaluation removes its notices, due or not, in this version; an older one leaves them (`deploy.md`).
- **A request that changes nothing announces nothing:** it ends before the batch.
- **The inbox** is for the active role parent only, the newest first, 30 to a page. The cursor is the time and the ID, because a whole section shares a time. It gives the child with their gender, because Arabic words agree with it, the section, the day and the start, never a grade or a text.
- **"Seen" names the notices that were shown, not a time.** A notice is stored with the time at which its request began, so one that commits while the page is read would be marked without ever being shown. Every other ID is ignored, all alike. It writes no audit entry: it changes only the caller's own mark.
- **Kept for six months,** then removed by a daily job of its own (T1), because accounts cannot know this module. Not in the backup: the inbox is empty after an import.
- **Revert:** revert the pull request and deploy. The table stays and is ignored, and the database keeps it in step with the links.

## D-140: The parents' inbox, its page (T3.1; applies D-103, D-117, D-139)

- **Status:** accepted. The maintainer approved the states and texts beyond screen 11 on 2027-01-02 (T3).
- **The bell of the app bar,** as for the admin: the layout reads the inbox once for the dot and the page. It reads again when the page opens and when the app comes back to the front, because there is no push yet. Without an answer, what was there stays, with its dot.
- **Opening the page marks what it shows,** after it has read again, by the notices' IDs. They stay marked as new until the page is left, and nothing is marked while the app is in the background. A mark that did not arrive is sent at the next visit, without a message. The dot stays while an older page holds something that was never shown.
- **The words agree with the child's gender.** «اليوم» is said only on the day of the class; under every title stand the section, the day and the start.
- **The inbox has a hook of its own** (T1), not `useRead`: that one shows an error in place of what it had, and here the list and the dot must survive. Older pages stay below the newest one while the page is open.
- **The teacher's two sentences that parents are told,** at sending and at a correction (screens 3 and 7), come with the push in T3.2, not now. Until then a notice waits in the app, and a teacher must not believe that a parent already knows of an absence.
- **Revert:** revert the pull request and deploy. The bell's page shows its empty state again.

## D-141: What a parent reads about their children (T3.3; applies D-119, D-126, D-137)

- **Status:** accepted (approved in the package, D-119), and the maintainer answered the one open question on 2027-01-02, below (T3).
- **A module `family`,** above every module it reads and below none. It only reads: `GET /api/parent/children` and `GET /api/parent/children/{studentId}/history`, for the active role parent.
- **The link is inside every query for a child's statuses, grades, notes and assignment,** not only asked before. For the name, the section and the next class it is read again at the end. So a parent who is unlinked in the middle of a request gets nothing more. Someone else's child, an erased one and an ID that nobody has are the same 404.
- **The record** has 30 sessions a page, the newest first, of every section the child was ever in. The cursor is the day and the start, because the database allows a child one section a day. Only submitted sessions are in it.
- **The next class** is the first one in the next 60 days that is not over, cancelled, closed or submitted. After a transfer it can be in the new section, and names it.
- **It names no teacher and no other child, and counts nobody.** A newly linked parent sees the whole history, notes included (accepted in the package).
- **An evaluation is readable as soon as it is saved;** only its notice waits ten minutes (D-139). So a parent who looks in those minutes can see a grade that the teacher still corrects. The maintainer accepted this (T3).
- **A text that cannot be read** is said to be unavailable, and the rest still opens, as for the teacher.
- **Revert:** revert the pull request and deploy. Nothing is stored.

## D-142: The parent's pages (T3.3; applies D-103, D-117, D-141)

- **Status:** accepted. The maintainer approved the states and texts beyond screens 9, 10 and 12 on 2027-01-02 (T3).
- **Three tabs:** الرئيسية, السجل and التواصل, as on the approved screens. «النتائج» comes back with the exams (Phase 4).
- **One copy of the children for the three pages,** in the layout: read when a page opens and when the app comes back to the front. A read that fails takes nothing away: what was there stays under the message. The chosen child is kept between the pages, and only in memory.
- **The record loads when it is first opened** (annex T3.3), and is asked for early. It is read again when the app comes back, with the older classes kept below the newest page, as in the inbox (`roles/parent/paging.ts`). If the child is not the parent's any more, the list of children is read again and the child goes.
- **«إعادة المحاولة» takes itself away when it is pressed,** so the focus goes to the page's heading, on the parent's pages only (`roles/parent/page-failure.tsx`). The shared `LoadFailure` leaves the focus alone: it also stands in dialogs and under lists that go on, and both look after it themselves.
- **The record is held by child.** Choosing another child starts it anew, so an answer that comes late is never shown under another name.
- **The names are shown in full,** not the first name alone: the center's names are one text, and cutting one could be wrong.
- **The note is shown in the record too,** not only at home. Otherwise a parent could read it only until the next class.
- **Links to groups** open apart, with `noopener noreferrer`. Siblings of one section share its card.
- **The words for grades** are written again in the parent's strings, because the role may not load the attendance's (D-103). A test compares them.
- **Revert:** revert the pull request and deploy. The pages show their empty states again.

## D-143: Push to the phones, the server (T3.2; applies D-119, D-136, D-139)

- **Status:** accepted. The maintainer approved on 2027-01-02 (T3) that the two tables go to staging before the test on real phones, because staging deploys only from `main`, and the outbox's shape, which differs from the package (below). If the test shows a fault, a later migration corrects it.
- **A push has no content.** It only wakes the app, which shows one fixed text. Nothing about a child reaches a push service, and there is nothing to encrypt, so no library is needed: `platform/push/` signs with WebCrypto.
- **The server calls an address that a phone gave it, so only Apple's, Google's and Mozilla's are taken:** https, the default port, no user in it, the exact spelling a parser gives back. It is checked when it is stored and again before every send. Redirects are not followed, an answer's body is not read, and no address is ever logged or returned.
- **The public key is computed from the private one,** in the Worker, instead of a variable of its own as the package says (T2). The two can then never disagree. `VAPID_PRIVATE_KEY` is required from now on: nothing deploys without it.
- **The outbox has one row per phone and time** (T3), not one row per phone with a sequence number that is set again. A push added while another is on its way is a row of its own, so it cannot be lost, and everything due for a phone goes as one push. Failures and the pause after them stand on the phone's own row.
- **Attendance and the evaluation write it in their own batch,** from the notices just written, so nobody is pushed who has no notice. Present makes none, and neither does anything later than 48 hours after the class. Saving an evaluation again within its ten minutes makes no second push.
- **Sent at once after an attendance is answered** (`afterResponse`, `platform/http/`), and every five minutes by a job for the rest, evaluations included. A claim of one minute keeps two runs from sending the same one. A run that dies after a send makes it go twice, which the phone shows once.
- **404 and 410 delete the phone.** Anything else is tried again after 5, 10, 20 minutes and so on, or when the service says so, for 12 hours. A service that refuses our key is an error in the log.
- **The app sends the public key its address was made with,** and gets a 409 if it is not the current one. Otherwise an address from before a change of keys would be kept as good and refused for ever.
- **A new password, whoever sets it, and a disabled account delete the person's phones by a trigger,** so no way of doing it can forget. A session that ends by itself does not, because the push has no content, and neither does the recovery of a second factor. The app registers its phone again at every start, so push does not stay off. At the sixth phone, the one that was opened longest ago goes.
- **Not in a backup,** and the closed sign-in reset deletes the phones: a restored copy has addresses from before a sign-out.
- **Accepted:** if an evaluation is taken back within its ten minutes, because the student turned out to be absent, its push still goes, after the one about the correction. So does the push to a parent who was unlinked in those minutes. It says nothing but that something is new.
- **`Urgency: high` is sent for evaluations too,** where the package asks for it for attendance only (T2): one row can stand for both, and a parent waits for either.
- **A wrong key shows in the log as `push.refused`.** A small center may never reach the alert's ten errors in an hour, so look for it after the first deploy of each environment.
- **Revert:** revert the pull request and deploy. The tables stay and are ignored.

## D-144: Push to the phones, in the app (T3.2; applies D-103, D-117, D-143)

- **Status:** accepted. Screens 13 to 15 are approved in the package (D-119). The maintainer approved the states and texts beyond them, and the 30 days, on 2027-01-02 (T3).
- **The worker shows one fixed text, always and at once,** without asking the server and whatever a push carries: Safari takes the permission away from an app that shows nothing. A second one takes the place of the first and is heard again. Pressing it brings an open app to the front as it is, so nothing typed is lost; a closed app opens its inbox. An app that is already in front does not read its inbox at that moment, only when it comes back or the page is opened.
- **The phone registers again at every start and right after a new password,** for whoever is signed in and only where the permission was given. It does so after the page has loaded, quietly, from a chunk of its own. An address made with an older key is given up for a new one, once (the server's 409).
- **At sign-out the phone is forgotten first,** on the server and in the browser, while the session still lives. This waits two seconds at most, and for no registration still under way: that one stops, and makes no address any more. If the server was not reached, the browser's address is gone all the same, and the next push to it deletes the phone. If the sign-out itself fails, the phone is registered again.
- **The card «تفعيل الإشعارات» is on the parent's home only,** since only parents get notices. It shows while the phone was never asked, and «إغلاق» closes it for 30 days on that phone: there is no other way to turn them on. An iPhone has no push outside the app on its home screen, so there is no card there; the order of installing and allowing is T3.4.
- **Beyond the screens:** a failure shows the known message in the card, and the button tries again. A browser with a push service that the center does not send to (Edge on Windows) says «هذا المتصفح لا يستقبل إشعارات المركز. تبقى كل الإشعارات متاحة هنا.». Once the permission is given there, every start tries again and gives up silently.
- **The teacher's two sentences that parents are told** (D-140) come back only after the push has passed on real phones.
- **Revert:** the server part (D-143) with it or before it, never this part alone: pushes that an app does not show make Safari take the permission away.

## D-145: Who has the notifications on (T3.4; applies D-119, D-124, D-143)

- **Status:** accepted. Screens 18 and 27 are approved in the package (D-119). The maintainer approved what the person page says when they are off on 2027-01-02 (T3).
- **The admins see whether a parent is reached, and nothing else:** not how many phones, which ones, or since when. The push module gives the IDs of the people and keeps the rest to itself.
- **«بلا إشعارات» means a parent in ordinary use** (T2): the account is active and was signed in to, and no phone is registered under the key in force. A disabled account and one that waits for its first sign-in have their own words, so a parent is in one filter at most, and each row has one pill, as on the screen. The count, the filter and the pill are one set.
- **A phone under an older key does not count,** because nothing is sent to it. After a change of keys every parent shows as «بلا إشعارات» until they open the app again, which is the truth.
- **«مفعّلة» means that the server has an address.** If a parent blocks the notifications in the phone's settings, it still says so until the next push finds the address gone.
- **Only parents have it,** since only parents are sent notifications.
- **The parents' list takes a fifth read** (T2), side by side with the first two, so it waits no longer.
- **Revert:** revert the pull request and deploy. Nothing is stored.
