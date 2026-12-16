# Dar Al-Waqar (دار الوقار)

A management system for a single Quran memorization center: one responsive, mobile-first PWA for admins, teachers, parents and students, on top of a separate API, running on Cloudflare.

The product and engineering rules live in [`docs/`](docs/):

- [PRD](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Domain](docs/DOMAIN.md)
- [Decisions](docs/DECISIONS.md)
- [Roadmap](docs/ROADMAP.md)

## Prerequisites

| Tool     | Version                              | Install                                                                                                                                                                                                                                     |
| -------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js  | 26 LTS (from `.node-version`)        | A version manager that reads `.node-version`, such as [fnm](https://github.com/Schniz/fnm) with `--use-on-cd`, so other projects keep their own Node version                                                                                |
| pnpm     | 12.23.0 (pinned in `packageManager`) | `npm install -g pnpm@12.23.0`                                                                                                                                                                                                               |
| gitleaks | 8.30.1                               | Download from the [v8.30.1 release](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1), verify the SHA-256 against `gitleaks_8.30.1_checksums.txt`, extract it outside the repository and put it on `PATH` (or set `GITLEAKS_BIN`). |
| Chrome   | Current stable                       | The end-to-end tests (`pnpm e2e`, part of `pnpm check`) drive the installed Google Chrome, so Playwright downloads no browser.                                                                                                              |

## Getting started

```sh
pnpm install --frozen-lockfile   # also installs the git hooks
pnpm check                       # lint, architecture, types, generated files, tests with coverage, build, budgets, hygiene, supply chain, secrets
```

The full list of commands is in [CLAUDE.md](CLAUDE.md#commands).

Nothing deploys from a developer computer: staging deploys after CI passes on `main`, and production, rollbacks and data changes are started by hand in GitHub Actions ([the runbook](docs/operations/deploy.md), D-105).

## Contributing

Every change reaches `main` through a pull request that passes CI and is squash-merged. The pull request title and body become the commit message, so they follow the commit format: `type(scope): subject`, then a body ending in a `Refs:` line.

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md). Never open a public issue for one.

## License

[MIT](LICENSE)
