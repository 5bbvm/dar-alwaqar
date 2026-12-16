import { describe, expect, it } from 'vitest';
import { ciPassedFor, type Fetch } from './github.ts';

const SHA = 'a'.repeat(40);
const RUN = {
  head_sha: SHA,
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  path: '.github/workflows/ci.yml',
};

const answer = (
  status: number,
  body: unknown,
): { fetch: Fetch; urls: string[]; auth: string[] } => {
  const urls: string[] = [];
  const auth: string[] = [];
  const fetch: Fetch = async (url, init) => {
    urls.push(url);
    auth.push(init.headers['authorization'] ?? '');
    return new Response(JSON.stringify(body), { status });
  };
  return { fetch, urls, auth };
};

describe('ciPassedFor', () => {
  it('queries ci.yml for the commit on main and accepts a success', async () => {
    const stub = answer(200, { workflow_runs: [RUN] });
    await expect(ciPassedFor('owner/repo', SHA, 'tok', stub.fetch)).resolves.toBe(true);
    expect(stub.urls[0]).toBe(
      `https://api.github.com/repos/owner/repo/actions/workflows/ci.yml/runs?head_sha=${SHA}&event=push&branch=main&status=success&per_page=20`,
    );
    expect(stub.auth[0]).toBe('Bearer tok');
  });

  it('refuses when no run matches', async () => {
    const stub = answer(200, { workflow_runs: [{ ...RUN, conclusion: 'failure' }] });
    await expect(ciPassedFor('owner/repo', SHA, 'tok', stub.fetch)).resolves.toBe(false);
  });

  it('fails on an error answer or a malformed body', async () => {
    await expect(ciPassedFor('owner/repo', SHA, 't', answer(403, {}).fetch)).rejects.toThrow(
      'answered 403',
    );
    await expect(ciPassedFor('owner/repo', SHA, 't', answer(200, {}).fetch)).rejects.toThrow(
      'has no runs',
    );
  });

  it('refuses a malformed repository or commit before any request', async () => {
    const stub = answer(200, { workflow_runs: [] });
    await expect(ciPassedFor('owner/repo?x=1', SHA, 't', stub.fetch)).rejects.toThrow(
      'bad repository',
    );
    await expect(ciPassedFor('owner/repo', 'HEAD', 't', stub.fetch)).rejects.toThrow(
      'bad repository',
    );
    expect(stub.urls).toEqual([]);
  });
});
