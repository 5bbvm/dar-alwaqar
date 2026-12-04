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

1. **One ticket at a time,** from ROADMAP.md, and only that ticket. Record follow-ups instead of widening the scope.
2. **Plan first.** Before coding, present a short plan covering:
   - the approach and the files and modules it touches;
   - any schema changes;
   - how the ticket meets the security requirements (ARCHITECTURE.md §Security), threat by threat where relevant;
   - how it stays within the performance budgets;
   - how it will be tested.
     Wait for approval on non-trivial tickets.
3. **Implement,** then verify that the configuration and the behavior actually work. Do not assume they do.
4. **Report** what changed, how each requirement was verified, any deviations, and any follow-ups.
5. **At security gates,** run the OWASP WSTG assessment exactly as defined in ARCHITECTURE.md §Security testing. Never mark a test as passed unless it was actually performed.

Ambiguity or a conflict with the docs means stop and ask, never guess. Changing a decision requires a new entry in DECISIONS.md first.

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

- **UI:** Arabic only, right-to-left, mobile-first. Western digits (0–9) everywhere. Every user-facing string lives in one place.
- **Code:** code, comments, commits and docs are in English. Conventional Commits that reference the ticket ID.
- **Time:** the center's timezone is Asia/Amman. Hijri dates are for display only.
- **Public repository (D-036, D-037, D-043):**
  - Never commit anything that identifies an individual: names, addresses, phone numbers, email addresses. This covers code, tests, fixtures, docs and commit messages. Test data is synthetic.
  - Never commit security reports, findings, secrets, key material or counsel's advice text.

## Commands

Prerequisites: Node.js 26, pnpm 12.23.0, and gitleaks 8.30.1 on `PATH` (see README).

| Command                          | What it does                                                                                                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Installs dependencies under the supply-chain rules in `pnpm-workspace.yaml`, and installs the git hooks                                                                                             |
| `pnpm check`                     | **The single project-wide check.** It runs, in order and stopping at the first failure: lint, architecture, typecheck, contract, test with coverage, build, budgets, hygiene, supply-chain, secrets |
| `pnpm lint`                      | `biome ci .`: lint and format check, read-only                                                                                                                                                      |
| `pnpm fix`                       | Applies Biome's safe fixes and formatting                                                                                                                                                           |
| `pnpm architecture`              | Enforces the agreed structure: file placement and the import allowlist (D-062)                                                                                                                      |
| `pnpm typecheck`                 | `tsc -b` over every workspace project                                                                                                                                                               |
| `pnpm contract`                  | Fails if the generated files are stale (contract, client schema, Worker types), and checks every Wrangler environment's config (D-058, D-059, D-060)                                                |
| `pnpm generate`                  | Regenerates `apps/api/openapi.json`, `apps/api/worker-configuration.d.ts` and `packages/api-client/src/schema.gen.ts`                                                                               |
| `pnpm test`                      | Vitest, all projects; the API runs in workerd (D-057)                                                                                                                                               |
| `pnpm test:coverage`             | Vitest with Istanbul and the coverage thresholds (D-048, D-057)                                                                                                                                     |
| `pnpm build`                     | Builds every package that has a `build` script; the API's is `wrangler deploy --dry-run`, which uploads nothing                                                                                     |
| `pnpm budgets`                   | Checks each web entry's initial JS and the API Worker bundle against `budgets.json` (gzip); run it after `pnpm build`                                                                               |
| `pnpm hygiene`                   | Rejects per-file `@ts-nocheck`, disallowed commit identities (D-051, D-052, D-056), and lockfile entries that are not registry resolutions (D-054)                                                  |
| `pnpm supply-chain`              | Proves pnpm's supply-chain refusals against a local mock registry, offline (D-054)                                                                                                                  |
| `pnpm secrets`                   | gitleaks over the full git history and the working folder, with the personal-data rules (D-046)                                                                                                     |

Run the API locally with `pnpm --filter @dar-alwaqar/api dev` (`wrangler dev`; optional overrides in `apps/api/.dev.vars`, see `.dev.vars.example`).

**Git hooks** (installed by `pnpm install`):

- `pre-commit` checks the commit identity and runs gitleaks on staged changes. It fails closed if gitleaks is missing.
- `commit-msg` enforces `type(scope): subject`, a `Refs:` footer (D-049, D-055), and no personal data.

**CI** (`.github/workflows`, D-053): `ci.yml` runs `pnpm check`, dependency review, actionlint and zizmor; `pr-message.yml` validates the pull request title and body as the squash commit message. Changes reach `main` only through pull requests.
