// Fails if any commit's author or committer email, or (with --identity) the configured identity,
// is not the maintainer's GitHub noreply address (D-051). Used by `pnpm check` and the pre-commit hook.
import { execFileSync } from 'node:child_process';
import { ALLOWED_COMMIT_EMAILS, disallowedEmails } from './lib/authors.ts';

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' });

function hasCommits(): boolean {
  try {
    git('rev-parse', '--verify', '--quiet', 'HEAD');
    return true;
  } catch {
    return false;
  }
}

let emails: string[];
if (process.argv.includes('--identity')) {
  let configured = '';
  try {
    configured = git('config', 'user.email').trim();
  } catch {
    // No email configured: reported below as not allowed.
  }
  emails = [configured === '' ? '(none configured)' : configured];
} else if (hasCommits()) {
  emails = git('log', '--all', '--format=%ae%n%ce').split('\n');
} else {
  process.stdout.write('Commit identity: no commits yet.\n');
  emails = [];
}

const offending = disallowedEmails(emails);
if (offending.length > 0) {
  process.stderr.write(
    `Commit identity rejected (D-051). Only ${ALLOWED_COMMIT_EMAILS.join(', ')} may author or commit.\n` +
      `Found: ${offending.length} other address(es). Fix with: git config user.email <the noreply address>\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write('Commit identity: OK\n');
}
