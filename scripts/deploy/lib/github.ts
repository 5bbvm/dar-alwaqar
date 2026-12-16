// Reads `ci.yml`'s runs for one commit through the Actions API, with the job's read-only GITHUB_TOKEN
// (T0.8a plan §3.3). Used before a production deploy and a production migration.
import { ciSucceeded, type WorkflowRun } from './inputs.ts';

export type Fetch = (url: string, init: { headers: Record<string, string> }) => Promise<Response>;

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;

export async function ciPassedFor(
  repository: string,
  sha: string,
  token: string,
  fetchImpl: Fetch = fetch,
): Promise<boolean> {
  if (!REPOSITORY.test(repository) || !COMMIT.test(sha))
    throw new Error('bad repository or commit');
  const url =
    `https://api.github.com/repos/${repository}/actions/workflows/ci.yml/runs` +
    `?head_sha=${sha}&event=push&branch=main&status=success&per_page=20`;
  const response = await fetchImpl(url, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`the Actions API answered ${response.status}`);
  const body = (await response.json()) as { workflow_runs?: unknown };
  if (!Array.isArray(body.workflow_runs)) throw new Error('the Actions API answer has no runs');
  return ciSucceeded(body.workflow_runs as WorkflowRun[], sha);
}
