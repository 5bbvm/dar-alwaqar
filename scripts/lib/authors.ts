// Commit identity (D-051, D-052): only the maintainer's GitHub noreply address may author a commit.
// The maintainer also commits, except that GitHub's web-flow identity may commit the squash merges
// it creates on `main` (D-052). The web-flow identity is never accepted as an author.
export const ALLOWED_COMMIT_EMAILS: readonly string[] = [
  '140017066+5bbvm@users.noreply.github.com',
];
export const WEB_FLOW_COMMITTER_EMAIL = 'noreply@github.com';

export interface CommitIdentity {
  readonly sha: string;
  readonly author: string;
  readonly committer: string;
}

const FIELD_SEPARATOR = '\u001f';

/** The `git log --format` that `parseCommitIdentities` reads. */
export const IDENTITY_LOG_FORMAT = '%H%x1f%ae%x1f%ce';

/** Parses `git log --format=IDENTITY_LOG_FORMAT` output. */
export function parseCommitIdentities(log: string): CommitIdentity[] {
  return log
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const [sha = '', author = '', committer = ''] = line.split(FIELD_SEPARATOR);
      return { sha, author: author.trim(), committer: committer.trim() };
    });
}

/**
 * Returns the distinct identity problems. `onMain` holds the SHAs reachable from `main`, the only
 * commits that GitHub's web-flow identity may have committed.
 */
export function identityProblems(
  commits: readonly CommitIdentity[],
  onMain: ReadonlySet<string>,
): string[] {
  const problems = new Set<string>();
  for (const commit of commits) {
    if (!ALLOWED_COMMIT_EMAILS.includes(commit.author)) {
      problems.add(`author ${commit.author || '(none)'}`);
    }
    const committerAllowed =
      ALLOWED_COMMIT_EMAILS.includes(commit.committer) ||
      (commit.committer === WEB_FLOW_COMMITTER_EMAIL && onMain.has(commit.sha));
    if (!committerAllowed) problems.add(`committer ${commit.committer || '(none)'}`);
  }
  return [...problems];
}

/** Returns the distinct emails that are not allowed (used for the configured identity). */
export function disallowedEmails(emails: readonly string[]): string[] {
  const offending = emails
    .map((email) => email.trim())
    .filter((email) => email !== '' && !ALLOWED_COMMIT_EMAILS.includes(email));
  return [...new Set(offending)];
}

const SHA = /^[0-9a-f]{40}$/;

/** Validates a `<base>..<head>` range of full SHAs, as CI passes it for a pull request. */
export function parseRange(value: string): { base: string; head: string } | undefined {
  const [base = '', head = '', ...rest] = value.split('..');
  if (rest.length > 0 || !SHA.test(base) || !SHA.test(head)) return undefined;
  return { base, head };
}
