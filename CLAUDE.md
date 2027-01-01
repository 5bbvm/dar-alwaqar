# Dar Al-Waqar (دار الوقار)

Management system for a single Quran memorization center: one responsive, mobile-first PWA with four roles (admin, teacher, parent, student) on top of a separate API.

These documents set the **what** and the **rules**. The **how** is yours to design, within these rules.

- `docs/PRD.md`: scope and behavior
- `docs/ARCHITECTURE.md`: stack, principles and quality requirements
- `docs/DOMAIN.md`: core entities and invariants
- `docs/DECISIONS.md`: decisions and their reasons
- `docs/ROADMAP.md`: phases and tickets

## Non-negotiables

No ticket may trade any of these away.

1. **Security:** very high. The system holds children's data.
2. **Performance:** very fast on mid-range phones over mobile data.
3. **Quality:** production-grade, correct and fully tested.
4. **Extensibility:** new features are added as new modules, without reworking existing ones.
5. **Low running cost:** no infrastructure the current scale does not need.

If a requirement in a ticket conflicts with these, stop and raise it.

## Engineering standard and your role

- Work to the standard of a world-class senior or staff engineer. Follow established industry practice: OWASP guidance, secure-by-default design, twelve-factor configuration, and clean module boundaries.
- The decisions in these docs, the stack and platforms included, are reasoned positions, not dogma. You are expected to **challenge them**. If you see a better option, a risk, a cost trap or an outdated assumption (pricing, limits, library status), raise it with evidence before acting:
  - what you propose;
  - why, measured against the non-negotiables;
  - the trade-offs and the cost of switching.
- We decide together, and accepted changes are recorded in DECISIONS.md. Never deviate silently, and never adopt a change before it is approved.
- **Agreed structure (D-062):** every step follows the agreed structure (ARCHITECTURE.md §Code structure): no ad-hoc file placement and no one-off patterns, so expansion stays easy and failures are easy to diagnose. The structure rules are enforced mechanically in `pnpm check`. A new pattern or a new kind of place needs a DECISIONS.md entry before its first use.

## How we work

Work runs in **batches with decision tiers** (D-066). An independent reviewer gates each ticket; the maintainer gates batches and one-way decisions.

1. **Batch plan.** One document per batch: for each ticket, the scope, the acceptance criteria, and the threat, performance and test notes, plus the order and the dependencies, and every T3 decision the batch needs. For Phases 1 to 3 it is one approval package (D-116). An Opus reviewer reviews it, then the maintainer approves it once.
2. **One ticket at a time** within the batch, and only that ticket's scope. Record follow-ups instead of widening the scope. The next ticket may be built while the previous one is in review (D-116).
3. **Ticket plan.** In Phases 1 to 3 the approved package replaces it (D-116); a ticket that must deviate stops as T3, and its plan is reviewed before coding. Otherwise, before coding, write a short plan covering:
   - the approach and the files and modules it touches;
   - any schema changes;
   - how the ticket meets the security requirements (ARCHITECTURE.md §Security), threat by threat where relevant;
   - how it stays within the performance budgets;
   - how it will be tested.
     An independent reviewer reviews it: Opus for security-relevant or non-trivial tickets, Sonnet for small ones. The reviewer's approval means go.
   - **Who drafts and builds (D-090):** security-critical plans and implementation are drafted by the main model, never delegated to Sonnet. Sonnet only gets low-risk, well-specified execution.
4. **Decision tiers.** When unsure of the tier, use the higher one.
   - **T1, decide and log:** reversible choices inside existing decisions and standards. Record in DECISIONS.md when they set a pattern.
   - **T2, decide with reviewer concurrence,** flagged in the batch report for the maintainer's retroactive veto: reversible changes to a recorded decision, a new dependency or pattern, a budget or limit change.
   - **T3, stop that ticket and ask:** one-way or high-stakes. Data model, migrations and retention; authentication, sessions or cryptography; anything weakening a security control; data region or data protection; product scope or behavior; cost increases; install scripts; destructive or irreversible GitHub or Cloudflare actions; anything touching production. A UI design approval is always T3.
5. **Questions never idle the session.** Queue a T3 question, park its ticket on its branch, and continue with the next unblocked ticket. For T1 or T2 uncertainty, take the most reversible option and mark it "provisional" in DECISIONS.md. Notify the maintainer only when a T3 question blocks all remaining work, or when the batch is done.
6. **Implement,** then verify that the configuration and the behavior actually work. Do not assume they do.
7. **Merge.** Each ticket is its own squash-merged pull request, merged once CI is green, the independent review approved, the evidence is attached to the pull request, and the ticket has no unapproved T3 item.
8. **Stop and report** on: a security finding of medium severity or higher; the same CI failure three times; the reviewer and the implementer disagreeing twice on the same point; scope growing beyond the approved batch plan; evidence that an earlier decision was wrong.
9. **Batch report:** the done items with their pull requests and evidence; the decisions taken, one line each, with the tier and how to revert; the provisional choices; the questions as one numbered list, with options and a recommendation; the next proposed batch.
10. **At security gates,** run the OWASP WSTG assessment exactly as defined in ARCHITECTURE.md §Security testing. Never mark a test as passed unless it was actually performed.

Ambiguity or a conflict with the docs means stop and ask (T3), never guess. Changing a decision requires a new entry in DECISIONS.md first.

**The maintainer's machine:** never change anything system-wide on it (global runtimes, PATH, global packages, system settings) without asking first and explaining the impact on other projects. Project-local changes inside this repository are not covered by this rule.

**Credentials and permissions:** the maintainer's GitHub token keeps broad scopes for other projects, so:

- Use credentials and permissions only for what the current approved task needs, and only on this repository. Never touch other repositories, organizations, gists or account settings.
- Any destructive or irreversible action on GitHub or Cloudflare (deleting, changing visibility, changing protections or rulesets, rotating secrets, force pushing) requires the maintainer's explicit approval first, even when the token allows it.
- Never print tokens or secrets, and never write them to files or logs.
- When a task needs a new scope, request the minimum one, and remove it after use.

## Definition of Done

- One project-wide check command (lint, types, tests, build, budgets) passes locally and in CI.
- New behavior is covered by tests. Every endpoint has authorization tests covering allowed roles, denied roles and other users' resources.
- No weakened type safety, no unhandled errors, no secrets, no debug output.
- Docs are updated whenever behavior, structure or a decision changed. Keep the Commands section below current.

## Conventions

- **UI:** Arabic only, right-to-left, mobile-first. Western digits (0–9) everywhere. Every user-facing string lives in a catalogue: the shared one, or the `strings.ts` of the part that loads it (D-117).
- **Code:** code, comments, commits and docs are in English. Conventional Commits that reference the ticket ID.
- **Time:** the center's timezone is Asia/Amman. Hijri dates are for display only.
- **Public repository (D-036, D-037, D-043):**
  - Never commit anything that identifies an individual: names, addresses, phone numbers, email addresses. This covers code, tests, fixtures, docs and commit messages. Test data is synthetic.
  - Never commit security reports, findings, secrets, key material or counsel's advice text.

## Commands

Prerequisites: Node.js 26, pnpm 12.23.0, gitleaks 8.30.1 on `PATH`, and an installed Google Chrome for the end-to-end tests (see README).

| Command                          | What it does                                                                                                                                                                                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Installs dependencies under the supply-chain rules in `pnpm-workspace.yaml`, and installs the git hooks                                                                                                                                               |
| `pnpm check`                     | **The single project-wide check.** It runs, in order and stopping at the first failure: lint, architecture, typecheck, contract, test with coverage, build, budgets, e2e, hygiene, supply-chain, bare-deploy, secrets                                 |
| `pnpm lint`                      | `biome ci .`: lint and format check, read-only                                                                                                                                                                                                        |
| `pnpm fix`                       | Applies Biome's safe fixes and formatting                                                                                                                                                                                                             |
| `pnpm architecture`              | Enforces the agreed structure: file placement, the import allowlist, and role-only code under `roles/<role>/` (D-062, D-103)                                                                                                                          |
| `pnpm typecheck`                 | `tsc -b` over every workspace project                                                                                                                                                                                                                 |
| `pnpm contract`                  | Fails if the generated files are stale (contract, client schema, Worker types), checks every Wrangler environment's config and its deploy keys, and checks the migrations lock (D-058, D-059, D-060, D-072, D-105)                                    |
| `pnpm generate`                  | Regenerates `apps/api/openapi.json`, `apps/api/worker-configuration.d.ts` and `packages/api-client/src/schema.gen.ts`                                                                                                                                 |
| `pnpm test`                      | Vitest, all projects; the API runs in workerd (D-057)                                                                                                                                                                                                 |
| `pnpm test:coverage`             | Vitest with Istanbul and the coverage thresholds (D-048, D-057)                                                                                                                                                                                       |
| `pnpm build`                     | Builds the web app first (the Worker serves its files), then every other package with a `build` script; the API's is `wrangler deploy --dry-run`, which uploads nothing                                                                               |
| `pnpm budgets`                   | Checks each web entry's and each role's first-load JS, every lazy chunk, each lazy path (the admin sign-in step), the role-chunk isolation, the library placements and the API Worker bundle against `budgets.json` (gzip); run it after `pnpm build` |
| `pnpm e2e`                       | Runs the Playwright end-to-end tests on the installed Chrome against the built app and the real API (`wrangler dev`) on a fresh local database of synthetic accounts, all in a temporary folder deleted afterwards; run it after `pnpm build`         |
| `pnpm hygiene`                   | Rejects per-file `@ts-nocheck`, disallowed commit identities (D-051, D-052, D-056, D-113), lockfile entries that are not registry resolutions (D-054), and tracked files that could redirect wrangler or pnpm next to a token (D-105)                 |
| `pnpm supply-chain`              | Proves pnpm's supply-chain refusals against a local mock registry, offline (D-054)                                                                                                                                                                    |
| `pnpm bare-deploy`               | Proves that a deploy without `--env` is refused, against a stub of the Cloudflare API, offline (D-115)                                                                                                                                                |
| `pnpm secrets`                   | gitleaks over the full git history and the working folder, with the personal-data rules (D-046)                                                                                                                                                       |

Database: write a migration in `apps/api/migrations/`, then lock it with `pnpm --filter @dar-alwaqar/api migrations:lock`; apply locally with `pnpm --filter @dar-alwaqar/api db:migrate:local` (D-072).

First admin: `pnpm --filter @dar-alwaqar/api bootstrap:admin` prompts for the admin's name and gender, prints a login code and a temporary password once, and does nothing if an admin exists (`docs/operations/bootstrap-admin.md`). MFA break-glass: `pnpm --filter @dar-alwaqar/api break-glass:mfa`, after checking the admin's identity face to face, following `docs/operations/mfa-break-glass.md` (D-097). Both work on the local database; `--remote <staging|production>` is for the account holder only, in their own terminal, with a D1-only token made for that run (D-106). Erasures (D-107, `docs/operations/erasure.md`): `pnpm --filter @dar-alwaqar/api erase:person` asks the Worker to erase one person, `erasures:reconcile` repeats the recorded erasures after a restore while the service is closed, and `erasures:status` shows a request's result; `--remote` as above. Access after a restore (D-131, `docs/operations/restore.md`): `pnpm --filter @dar-alwaqar/api access:save --file <new file outside the repository>` copies the audit log's entries about access before the restore, and `access:reapply --file <file>` takes away again what the restore gave back, while the service is closed; `--remote` as above. Restore (D-110, `docs/operations/restore.md`): `pnpm --filter @dar-alwaqar/api backup:import --file <backup> --sha256 <recorded hex> --remote <env>` takes a backup of either format (D-130), refuses one whose SHA-256 is not the recorded one, asks for the environment's age private key, decrypts in memory and imports into a database at the backup's migrations; `data.yml` runs Time Travel, `migrate` with `up_to`, and the sign-in reset fix. Audit digest (D-109, D-130, `docs/operations/observability.md`): `pnpm --filter @dar-alwaqar/api audit:digest --file <backup> --sha256 <recorded hex> [--after N] [--up-to N] [--prev <hex>]` asks for the age private key and prints the digest of the backup's audit rows. Breached-password list: `pnpm --filter @dar-alwaqar/api blocklist <wordlist> --sha256 <hex> --source <name> --out migrations/NNNN_password_blocklist_data.sql` (repeat `--out` to split it; D-076, D-085, D-106).

Run the app and the API locally with `pnpm build`, then `pnpm --filter @dar-alwaqar/api dev` (`wrangler dev` serves the built web app and the API on one origin; optional overrides in `apps/api/.dev.vars`, see `.dev.vars.example`).

**Git hooks** (installed by `pnpm install`):

- `pre-commit` checks the commit identity and runs gitleaks on staged changes. It fails closed if gitleaks is missing.
- `commit-msg` enforces `type(scope): subject`, a `Refs:` footer (D-049, D-055), and no personal data.

**CI** (`.github/workflows`, D-053): `ci.yml` runs `pnpm check`, dependency review, actionlint and zizmor; `pr-message.yml` validates the pull request title and body as the squash commit message. Changes reach `main` only through pull requests.

**Deploys** (D-105, runbook `docs/operations/deploy.md`): after `check` passes on `main`, `ci.yml` deploys staging, then checks the live app (`staging-smoke`). `deploy.yml` (production deploy, rollback, the staging proofs) and `data.yml` (migrations and `apps/api/data-fixes/`) are started by hand with a typed confirmation: for staging the implementer may start them, for production only the maintainer (D-116). Worker secrets for an environment: `pnpm --filter @dar-alwaqar/api deploy:secrets --env <env> --vault <bw|op> --repo <owner/name>`, on the account holder's computer only; `--only <name>` adds one later secret to an environment in use (D-136, `docs/operations/notes-keys.md`). Changes to the workflows, `scripts/deploy/**`, `tools/deploy/**`, `apps/api/wrangler.jsonc`, `apps/api/wrangler.jobs.jsonc` and `apps/api/data-fixes/**` are merged by the implementer only under the conditions of D-112. Only the maintainer approves a production deployment.

**Backups** (D-108): the jobs Worker (`apps/api/src/jobs.ts`, `apps/api/wrangler.jobs.jsonc`) writes an encrypted backup every night at 03:00 in Amman; each environment's `BACKUP_RECIPIENT` is its `age` public key (`docs/operations/backup-keys.md`). `SERVICE_MODE` must be the same in both Wrangler files.
