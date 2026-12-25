// Commit identity check (D-051, D-052). Used by `pnpm check` and the pre-commit hook.
//   --identity                 checks the configured git identity (pre-commit hook)
//   CHECK_AUTHORS_RANGE=a..b   checks only the commits of a pull request (CI; full SHAs)
//   otherwise                  checks every ref, except Dependabot's remote branches: only the
//                              squash merges of its pull requests reach `main` (D-053, D-113)
import { execFileSync } from 'node:child_process';
import {
  ALLOWED_COMMIT_EMAILS,
  disallowedEmails,
  IDENTITY_LOG_FORMAT,
  identityProblems,
  parseCommitIdentities,
  parseRange,
} from './lib/authors.ts';

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' });

function refExists(ref: string): boolean {
  try {
    git('rev-parse', '--verify', '--quiet', ref);
    return true;
  } catch {
    return false;
  }
}

function fail(found: readonly string[]): void {
  process.stderr.write(
    `Commit identity rejected (D-051, D-052). Only ${ALLOWED_COMMIT_EMAILS.join(', ')} may author ` +
      `or commit; GitHub's web-flow may only commit squash merges on main, its own or Dependabot's.\n` +
      `Found: ${found.join('; ')}\nFix with: git config user.email <the noreply address>\n`,
  );
  process.exitCode = 1;
}

if (process.argv.includes('--identity')) {
  let configured = '';
  try {
    configured = git('config', 'user.email').trim();
  } catch {
    // No email configured: reported below as not allowed.
  }
  const offending = disallowedEmails([configured === '' ? '(none configured)' : configured]);
  if (offending.length > 0) fail(offending);
  else process.stdout.write('Commit identity: OK\n');
} else if (!refExists('HEAD')) {
  process.stdout.write('Commit identity: no commits yet.\n');
} else {
  const rangeValue = process.env['CHECK_AUTHORS_RANGE'] || undefined;
  const range = rangeValue === undefined ? undefined : parseRange(rangeValue);
  if (rangeValue !== undefined && range === undefined) {
    process.stderr.write('CHECK_AUTHORS_RANGE must be "<base sha>..<head sha>" (full SHAs).\n');
    process.exit(1);
  }
  const selection =
    range === undefined
      ? ['--exclude=refs/remotes/*/dependabot/*', '--all']
      : [`${range.base}..${range.head}`];
  const commits = parseCommitIdentities(
    git('log', `--format=${IDENTITY_LOG_FORMAT}`, ...selection),
  );

  const mainRefs = ['refs/heads/main', 'refs/remotes/origin/main'].filter(refExists);
  const onMain = new Set(
    mainRefs.length === 0
      ? []
      : git('rev-list', ...mainRefs)
          .split('\n')
          .filter(Boolean),
  );

  // Dependabot's commits are accepted in a pull request's own range (D-056) and on main (D-113).
  const problems = identityProblems(commits, onMain, { allowDependabot: range !== undefined });
  if (problems.length > 0) fail(problems);
  else process.stdout.write(`Commit identity: OK (${commits.length} commits)\n`);
}
