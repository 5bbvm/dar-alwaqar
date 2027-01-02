# Architecture

## System shape

The whole system runs on Cloudflare's developer platform (D-017). There is no server, operating system or container to manage.

- **One Worker, one origin:**
  - serves the static SPA (an installable PWA) as static assets;
  - serves the HTTP API under `/api`;
  - sends side effects from the outbox;
  - runs scheduled tasks.
- **D1** is the only relational datastore.
- **Cron Triggers** run scheduled work and repeat side effects that failed to send. **Queues** is not used for the first release; it is reconsidered before broadcasts and certificates (D-116).
- **R2** holds certificates and data exports. **Browser Rendering** produces certificate PDFs.
- **Separate environments in one account:** staging and production share **one Cloudflare account** (D-092). Each has its own Worker, D1 and R2 resources (and Queues, if used), rate-limit namespaces and API tokens. Production owns the only custom domain and has `workers.dev` off; staging runs on its `workers.dev` subdomain. Workers and D1 token permissions are account-wide, so deploy control is the main safeguard (D-092).
- **Staging access:** staging is reachable only through Cloudflare Access (D-042).
- **Placement:** the Worker runs next to the D1 primary, not at the user's edge PoP (D-026). Static assets are still served from the edge.

## How the stack and platforms are chosen

Every component, whether a library, a service or a hosting platform, must earn its place against these criteria, in this order:

1. **Security:** a smaller attack surface wins. Prefer managed platforms that remove whole classes of risk (OS patching, exposed ports, DDoS) over infrastructure we must harden ourselves.
2. **Performance:** fast for users in Jordan, on mid-range phones over mobile data.
3. **Cost:** prefer generous free tiers and services included in a platform we already pay for. Do not pay separately for something a chosen platform provides cheaply or for free. Total monthly cost is judged across the whole stack, not per component.
4. **Quality and longevity:** a mature, well-maintained, well-documented choice that fits TypeScript end to end and is well understood by AI coding tools.
5. **Operational simplicity:** fewer moving parts for a single maintainer.

Each entry in the stack table below carries its reason. Pricing and platform limits change, so they are re-verified at T0.0 and whenever a choice is revisited.

## Stack

Use the latest stable versions at the time of scaffolding, and pin them exactly. Exceptions are recorded in DECISIONS.md (currently D-057: a prerelease miniflare in dev tooling; D-059: TypeScript 6 for the client generator only).

| Concern            | Choice                                                                                                                                                   | Why                                                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform           | Cloudflare Workers Paid, one account for both environments (~$5/month)                                                                                   | No server to harden; DDoS protection and WAF built in; one flat price covers everything at our scale. Paid is needed for the per-request CPU time password hashing requires |
| Tooling runtime    | Node.js 26 LTS (D-032)                                                                                                                                   | Runs Wrangler, Vite and the tests; never production                                                                                                                         |
| Language           | TypeScript 7 (strict), end to end (D-045)                                                                                                                | One language and shared types across web and API; the native compiler type-checks fast                                                                                      |
| Repo               | pnpm workspaces: `apps/web`, `apps/api`, `packages/shared`, `packages/api-client` (generated client, D-059)                                              | Shared schemas and types without publishing packages                                                                                                                        |
| API                | Hono, with zod-based validation that produces an OpenAPI contract; the web app uses a typed client generated from it                                     | Native to Workers, tiny and fast; a single source of truth for the contract                                                                                                 |
| Database           | Cloudflare D1 + Drizzle ORM, versioned migrations                                                                                                        | Included in the plan; 30-day point-in-time recovery (Time Travel); no database server to run                                                                                |
| Jobs and schedules | Outbox table + Cron Triggers; Queues later if needed (D-116)                                                                                             | Included; retries from the outbox; no extra infrastructure                                                                                                                  |
| Web                | React + Vite, a small in-house router (D-101) + TanStack Query                                                                                           | Mature and well understood; the router library did not fit the first-load budget, so per-role code splitting uses literal lazy imports                                      |
| UI                 | Tailwind CSS + shadcn/ui on Base UI primitives (D-022), RTL                                                                                              | Small CSS output; accessible primitives; shadcn's default with first-class RTL                                                                                              |
| PWA and push       | Service worker; Web Push (VAPID) without content, signed in the Worker with WebCrypto, no library (D-119)                                                | Free; no third-party push service                                                                                                                                           |
| PDFs               | Cloudflare Browser Rendering (HTML → PDF)                                                                                                                | Chromium renders Arabic correctly; the free daily allowance covers certificate volume                                                                                       |
| Files              | Cloudflare R2 (private), streamed through the Worker after an authorization check (D-031)                                                                | No egress fees; same platform; no forwardable links                                                                                                                         |
| Quality tooling    | Biome, Vitest 5 with `@cloudflare/vitest-plugin` and Istanbul coverage (D-057), Playwright, Sentry                                                       | Tests run in the real Workers runtime; fast lint and format                                                                                                                 |
| Repository hygiene | gitleaks (a pinned binary) with personal-data rules, simple-git-hooks, and project scripts for commit messages and commit identity (D-046, D-049, D-051) | Secrets and personal data never reach the public repository; no commitlint dependency tree                                                                                  |
| CI                 | GitHub Actions on `ubuntu-24.04`, Dependabot, CodeQL default setup, dependency review, actionlint and zizmor (D-053)                                     | Free for a public repository; native to the host; no secrets in CI                                                                                                          |

Adding to or replacing anything in this table requires a decision entry.

## Architectural principles

- **Modular monolith.** The API is organized by business module (sections, people, attendance, evaluations, exams, notifications, and so on). A module owns its data and rules and exposes them only through its public interface. Modules never reach into each other's tables.
- **Extension by addition.** A new feature (for example, memorization tracking) arrives as a new module that reacts to existing events and uses existing interfaces. Existing modules should not need restructuring. Design every module with this in mind.
- **Layering.** HTTP handlers stay thin, business rules live in services, and persistence is isolated. Business rules can be tested without HTTP.
- **One source of truth for contracts.** Validation schemas define the API contract and the client types. There are no hand-written duplicates.
- **Side effects run through jobs.** Notifications and PDFs are triggered reliably by the change that causes them (via the outbox) and processed asynchronously, with retries and idempotent handlers.
- **Platform-aware data access.** D1 has no interactive transactions. Multi-statement writes use atomic batches, and the invariants in DOMAIN.md are enforced by database constraints wherever possible. All persistence stays behind the repository layer, so moving to another SQL database remains a contained change.
- **Few round trips.** Each request reaches the database in as few round trips as possible: one batch per screen is the goal. The Worker runs next to the D1 primary (D-026), so a round trip costs milliseconds, not a crossing out of Jordan. The D1 region is provisionally the EU jurisdiction (D-068); the data-protection gate confirms or changes it. Read replicas are used only if measurements show the need.
- **Reliable side effects.** A change and its side effect are written together through a transactional outbox in one D1 batch, then sent at once; a five-minute job repeats what failed (D-027, D-116).
- **Bulk writes** are split into statements of at most 100 bound parameters (D1's limit) inside one batch.
- **Simplicity.** Choose the simplest design that keeps every non-negotiable. Add no abstraction, dependency or infrastructure before there is a need for it.

## Code structure

Every step follows this structure (D-062). Placement and dependency rules are enforced by `pnpm architecture`, part of `pnpm check`. A new pattern or a new kind of place needs a DECISIONS.md entry before its first use.

```
apps/api/src/
  index.ts              Worker entry: validates config at global scope (D-058), bindings on first use (D-111), and exports the request and cron handlers
  jobs.ts               the jobs Worker's entry: the nightly backup and audit digest, configured by wrangler.jobs.jsonc; config at global scope, bindings on first use (D-108, D-109, D-111)
  app.ts                composition root: platform middleware and the module registry
  platform/             cross-cutting infrastructure, no business rules (config, crypto, db, erasure, http, jobs, observability, push, ratelimit, storage)
  modules/<domain>/
    index.ts            the module's only public entry point
    jobs.ts             its entry point for the jobs Worker, imported only by src/jobs.ts (D-108)
    routes.ts           HTTP layer: thin handlers, declared with defineRoute (contract and access)
    service.ts          business rules (a folder service/ when it grows, never both at once)
    access.cases.ts     the module's access-matrix cases, as data (D-086)
    repository.ts       persistence
    model.ts            the module's schemas, types and config slice (usable by every layer of the module; a folder model/ when it grows, never both)
  testing/              test-only helpers, imported only by tests (*.setup.ts: Vitest setup files; *.workerd.ts: helpers that need workerd, D-084; may import vitest, D-089). Module fixtures for erasure sit next to the module as *.fixture.workerd.ts (D-089)
apps/api/migrations/    forward-only SQL migrations, migrations.lock.json and a README (D-072)
apps/api/data-fixes/    reviewed SQL data fixes run only by data.yml; staging/ for staging-only fixes (D-105)
apps/api/scripts/       build-time checks, generators and maintenance commands (scripts/maintenance is not checked by pnpm architecture; it may import only platform/crypto, platform/db/sql and Node built-ins, D-084)
apps/web/src/
  main.tsx              entry: mounts the app and registers the service worker
  app/                  the router table, the session gate, the root and the browser wiring
  platform/<area>/      cross-cutting code with no screens (api, i18n, router, pwa, telemetry)
  ui/                   design-system components, tokens, the font and the one icon set
  features/<name>/      one folder per screen area (auth, shell, attendance, ...)
  roles/<role>/         one layout per role, loaded only for that role; never imports another role;
                        code reachable only from a role lives under it (D-103)
  roles/admin/sign-in/  the admin second-factor step, a second lazy entry loaded before the session (D-103)
  sw/                   the service worker, its own TypeScript program
  testing/              test-only helpers
apps/web/scripts/       build, budget and end-to-end tooling
apps/web/e2e/           Playwright end-to-end tests (pnpm e2e)
scripts/                repository-wide checks (pnpm architecture, hygiene, ...)
scripts/deploy/         the deploy steps run in the build jobs and next to a Cloudflare token: Node built-ins only,
                        no process spawning or dynamic loading (D-105)
tools/deploy/           the only package a token job installs: the pinned wrangler (D-105)
```

A layer may become a folder of the same name when it grows. `packages/*` have a free layout. `apps/web`'s places and import allowlist are recorded in D-100, amended by D-103. The rules are an allowlist: any import that is not allowed is denied, including type-only imports and re-exports (D-062).

- **Dependency direction:** `routes → service → repository → platform/db`. No reverse imports and no skipped layers. Every layer may use its module's `model` and the rest of `platform`. Only `index.ts`, tests and Vitest setup files (`testing/*.setup.ts`) may import `cloudflare:*`.
- **Between modules:** only through the other module's `index.ts`, only from a service, and with no cycles between modules.
- **Platform** never imports modules. Packages never import apps. Only `platform/db` itself, `platform/http` (which names the `Database` type in `AppDeps`), `platform/erasure` (D-089), `testing/` and repositories may import `platform/db`.
- **Platform services** reach modules through `register(app, deps)`; the composition root builds `deps` once (D-072). Services pass `deps.db` to their repositories.
- **SQL** is written only with the `sql` tag: every value is a bound parameter, and there is no raw-SQL API (D-072).
- **Requests** carry a `TraceContext` (`requestId`, `correlationId`, `origin`) that propagates to the outbox, queues, logs and Sentry (D-060).
- **GET and HEAD write nothing**, except the session touch (at most one `UPDATE sessions` per 5 minutes). This is enforced by `get-no-write.test.ts`, not at runtime (D-080).
- **Tests** sit next to the code they test.

## Security requirements

The target is OWASP ASVS Level 2. For every ticket, the plan must state how each relevant threat below is handled, and tests or verification must prove it.

1. **Authentication:**
   - Strong password storage: Argon2id with m = 7 MiB, t = 5, p = 1 (OWASP's low-memory equivalent), a per-isolate cap on concurrent hashes, and measurements in T0.5 (D-034).
   - Server-side sessions (D-005) that persist in the browser and the installed PWA alike (D-035). Revocation is instant.
   - **Session lifetimes (D-040):**
     - Non-admin sessions expire after 30 days of inactivity (sliding), with a 90-day absolute maximum.
     - Sessions holding the admin role have a 12-hour idle timeout and a 7-day absolute maximum.
     - The password is re-entered before sensitive actions: password or MFA changes, exports, and backup download.
   - Password policy (D-074): at least 8 and at most 128 code points, NFKC-normalised, no composition rules; passwords on the breached list (D-076) or containing the login code, the name or the center name are rejected.
   - Brute-force and credential-stuffing protection. Rate limiting and lockout checks run **before** any password hashing, because Argon2 is memory-heavy and must not be usable to exhaust the server.
   - Forced password change on first login, and mandatory MFA for admins with a safe recovery path (D-039, D-098). An admin enrols a passkey and a TOTP app before MFA is active and uses either at sign-in; a correct password alone opens only a short second-factor step, never a session. Ten offline single-use recovery codes are issued at activation. Another admin can reset an admin's MFA with a one-time enrolment code handed over face to face (D-096), and the account holder has an audited break-glass command (D-097), run on a deployed database from their own computer (D-106). Every admin sees the security notices (D-096). An admin session's absolute lifetime runs from MFA completion. Recovery does not depend on a second admin. The WebAuthn verifier is our own (D-099).
2. **Authorization:** deny by default. Every endpoint enforces role **and** ownership, declared with `access` and checked at load time, by the guard and by the access matrix (D-086). A teacher reaches only their own sections, a parent only their own children, a student only themselves. Insecure direct object reference (IDOR) is tested on every endpoint.
3. **Injection:** SQL, command and template injection, including in PDF generation.
4. **Cross-site attacks:** XSS, CSRF and clickjacking. This includes a strict Content Security Policy and the full set of security headers.
5. **Sensitive data:** collect as little as possible about minors. Nothing sensitive goes into logs or error responses.
   - **Logs and errors (D-060):** errors are RFC 9457 problem responses with fixed titles and stable codes. Logs are allowlisted typed events, with no bodies, queries, headers, IPs or error messages, and Workers Logs' automatic invocation logs are off.
   - **Which fields:** the data-protection gate sets the data inventory. The sensitive fields are then listed in DOMAIN.md, and each is visible only to the roles that need it.
   - **How (D-119, for the notes and assignments about a child):** application-level AES-256-GCM. The key is a per-environment Worker secret. Each value stores its key ID, so keys can be rotated.
   - **What it protects:** data in exports, backups, Time Travel and the dashboard's data browser. It does **not** protect against a compromised Worker, which holds the key; the other controls in this section address that.
6. **Abuse:** rate limits and request size limits, and no endpoint that can be used to exhaust server resources.
   - Request bodies are capped at 100 KB API-wide; a route may only lower the cap.
   - Login protection is keyed primarily per account, using durable counters in D1. Per-IP limits are generous, because users share IPs behind carrier NAT (D-025). The Workers rate-limit binding is per location and eventually consistent, so it is used only for per-IP limits.
   - Spend controls guard against denial-of-wallet (D-033).
7. **Supply chain:** few dependencies, pinned versions, and automated update and vulnerability checks. pnpm `minimumReleaseAge` is 7 days, with a documented exception for urgent security patches (D-024).
   - pnpm's release-age, exotic-source, trust-downgrade and install-script refusals are proven on every check by an offline mock-registry test. The lockfile may only hold registry integrity resolutions (D-054).
   - wrangler's refusal of a deploy without `--env` is proven on every check against an offline stub of the Cloudflare API (D-115).
   - CI actions are pinned by commit SHA, and CI tools by SHA-256. CI holds no secrets and runs with a read-only token (D-053).
   - **Public repository (D-036):**
     - GitHub secret scanning and push protection are on before the first push.
     - A pre-commit secret check runs locally.
     - No workflow that holds secrets runs on pull requests from forks.
     - Production deploys require approval through GitHub environment protection.
8. **Secrets and platform:**
   - Secrets are stored only as platform secrets and validated at startup.
   - Cloudflare API tokens are least-privilege and separate per environment, with an expiry where practical (D-092).
   - The Cloudflare account has MFA enabled.
   - Staging and production never share resources: each has its own Worker, D1 database, R2 buckets, rate-limit namespaces and tokens (D-092). They share one account, and Workers and D1 token permissions are account-wide. So production deploys and data operations run only through the approved GitHub Environment and guarded scripts (D-092).
9. **Traceability:** a tamper-resistant audit trail for account actions, record corrections, result publishing and exports. It is append-only, enforced at the database level by triggers, and the application's SQL cannot drop them (D-087). Erasure (anonymise or delete) is one batch with its audit entry and is checked against every column that references a person (D-089).
10. **Recovery:** recovery time is 4 hours or less (D-021). The mechanism is set in D-028. The recovery point depends on the scenario:
    - **Data damaged inside the account:** minutes, through Time Travel.
    - **Time Travel unavailable:** 24 hours, from the nightly export.
    - **Cloudflare account lost or compromised:** up to 7 days, from the weekly off-platform copy.
    - D1 Time Travel gives 30 days of point-in-time recovery inside the account. It restores in place, so drills run on staging only.
    - Each night, a second Worker, bound to the database and the backups bucket only (D-108), exports every table in parts, tagged with the schema version. A comparison of the database before and after proves that nothing changed in between (D-130). The parts are encrypted to a key held off Cloudflare and stored in a locked, bucket-scoped R2 bucket.
    - Each week, an admin downloads the latest encrypted export outside Cloudflare, through an admin-only streaming endpoint with re-authentication. That copy survives loss of the account.
    - The private key has two holders: the maintainer (in their password manager) and the center director (a sealed offline copy). See D-041 and `docs/operations/backup-keys.md`.
    - Every copy is covered by the retention procedure (D-020). The restore procedure, including the importer, has been tested.

## Security testing: OWASP WSTG

Security is verified against the **OWASP Web Security Testing Guide (WSTG)**. A full WSTG assessment is a phase gate, required at the milestones listed in ROADMAP.md and, after launch, as D-116 sets out. It is not required for every ticket, but each ticket's own tests must cover the threats it touches.

Every assessment follows these rules:

- Cover all 12 WSTG testing categories, including every injection test. Any test that does not apply is marked N/A, with the reason.
- Each finding reports:
  - the WSTG test ID and the OWASP Top 10 category;
  - severity;
  - evidence and reproduction steps;
  - the recommended fix.
- Test only the authorized scope, preferably in a staging environment. No destructive actions, and no exposure of real user data.
- A test is marked Pass only if it was actually performed.
- **Reports are never committed** (D-037). The repository is public. Assessments, findings and anything describing an unfixed weakness live only in the git-ignored local folder `security-reports/`.
- End with a summary table of every test and its status: Pass / Fail / Not Tested / N/A.

Fail findings of high or critical severity block the milestone until they are fixed and retested.

## Accessibility

Every screen meets WCAG 2.2 AA, including Arabic RTL screen-reader behaviour. Touch targets are at least 44×44 CSS px: that is deliberately stricter than AA's 24×24 (it is the AAA level), and it is not to be lowered (D-063).

## Performance budgets

These are outcomes. How they are met is up to the implementation. They are verified in CI where measurable, and with real-user monitoring otherwise.

Values and reasons are in D-064.

- **Initial JavaScript:** small enough for the login, parent and student screens to be interactive quickly on a mid-range Android phone over 4G. All caps are gzip-compressed sizes: at most 100 KB for each role's first load (the entry plus its layout chunk), 150 KB for the admin path, and 50 KB per lazily loaded route chunk. Admin code is never loaded for other roles.
- **Core Web Vitals:** LCP goal < 2.0 s, failing threshold 2.5 s; INP < 200 ms; CLS < 0.1 (field data, 75th percentile, mid-range Android over 4G).
- **API:** p95 < 150 ms for reads and < 250 ms for writes, measured at the server as Worker wall time (D-023). Password-hashing endpoints are exempt; T0.5 sets their target. Field Web Vitals cover the end-to-end experience. Each main screen loads in one request. The API Worker's bundle is at most 275 KB gzip, and the work stops for a decision at 270 KB (D-119).
- **Database:** no N+1 query patterns, indexed access paths, and paginated lists.

## Operations

- CI runs the full check on every change and must pass before merging (D-053):
  - every change reaches `main` through a pull request. A ruleset without bypass requires the `check`, `pr-message`, `dependency-review` and `workflow-lint` checks, linear history, and no force push;
  - pull requests are squash-merged. Their title and body become the commit message, validated before merging and again on `main`;
  - Dependabot pull requests are merged with `Refs: DEPS` (D-055), after their release notes are removed.
- Deploying is a deliberate action. Production deploys require approval through GitHub environment protection (D-036):
  - deploys run only from the protected `production` environment, restricted to `main`;
  - the production Cloudflare token is an environment secret, never a repository secret or a token on a developer machine, so there are no local production deploys. The one exception is the account holder's operator commands (bootstrap, break-glass, the importer, the erasure commands of D-107), run with a short-lived D1-only token because they handle personal data (D-104);
  - with a single maintainer, approval is a deliberate pause, not a two-person control;
  - the pipeline is built as D-105 records: a secretless build job, then a token job that runs only the pinned wrangler (hardened against `.env` and config redirects) and `scripts/deploy`. Staging deploys after green CI on `main`; production, rollback and data changes are dispatched by hand with a typed confirmation (runbook: `docs/operations/deploy.md`).

  Staging never holds real personal data. Releases are reproducible and can be rolled back to the previous version. Database migrations stay compatible with the previous release.
- Errors are monitored on both the web and the API, with structured logs, a health endpoint and an external uptime check.
- Infrastructure cost is around $5/month: one Workers Paid plan for both environments (D-092), with every component within its included usage. A domain adds about $1/month once bought.
- **Spend controls (D-033):** in the account:
  - a Workers spending limit set well above expected cost, because reaching it blocks Workers;
  - billing email alerts at a low threshold;
  - `limits.cpu_ms` in the Wrangler configuration.

  In production, the zone's WAF rate-limit rule sits in front of `/api/auth/*`.
- Scaling is automatic on Workers. If D1 ever becomes a constraint, moving to Postgres through Hyperdrive is the documented path. That move is confined to the repository layer and is taken only when metrics show the need.
