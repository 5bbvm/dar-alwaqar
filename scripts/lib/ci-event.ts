// Reads the GitHub Actions event payload safely: values are taken from the JSON file and never
// interpolated into a shell (D-053). Anything unexpected yields undefined, which callers treat as
// a failure.
const SHA = /^[0-9a-f]{40}$/;
const NULL_SHA = '0'.repeat(40);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The future squash commit message: the pull request title, a blank line and the body. */
export function pullRequestMessage(event: unknown): string | undefined {
  if (!isRecord(event) || !isRecord(event['pull_request'])) return undefined;
  const { title, body } = event['pull_request'];
  if (typeof title !== 'string') return undefined;
  if (body !== null && body !== undefined && typeof body !== 'string') return undefined;
  const text = typeof body === 'string' ? body.replace(/\r\n/g, '\n').trim() : '';
  return text === '' ? title : `${title}\n\n${text}`;
}

/** The pull request's `<base>..<head>` SHAs, for the identity check. */
export function pullRequestRange(event: unknown): string | undefined {
  if (!isRecord(event) || !isRecord(event['pull_request'])) return undefined;
  const { base, head } = event['pull_request'];
  if (!isRecord(base) || !isRecord(head)) return undefined;
  const baseSha = base['sha'];
  const headSha = head['sha'];
  if (typeof baseSha !== 'string' || typeof headSha !== 'string') return undefined;
  if (!SHA.test(baseSha) || !SHA.test(headSha)) return undefined;
  return `${baseSha}..${headSha}`;
}

/**
 * The git revision arguments that select the commits a push added: `before..after`, or everything
 * reachable from `after` when the branch is new.
 */
export function pushedRevisions(event: unknown): string[] | undefined {
  if (!isRecord(event)) return undefined;
  const { before, after } = event;
  if (typeof before !== 'string' || typeof after !== 'string') return undefined;
  if (!SHA.test(before) || !SHA.test(after) || after === NULL_SHA) return undefined;
  return before === NULL_SHA ? [after] : [`${before}..${after}`];
}

/** Splits `git log --format=%H%x00%B%x00` output into commits. */
export function parseCommitMessages(log: string): { sha: string; message: string }[] {
  const parts = log.split('\u0000');
  const commits: { sha: string; message: string }[] = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const sha = (parts[index] ?? '').trim();
    if (sha !== '') commits.push({ sha, message: parts[index + 1] ?? '' });
  }
  return commits;
}
