import { describe, expect, it } from 'vitest';
import { bareDeployProblems, EXPECTED_REQUESTS, requestLine, stubAnswer } from './bare-deploy.ts';

const REFUSAL =
  'X [ERROR] The following required secrets have not been set: AUTH_THROTTLE_KEY, MFA_TOTP_KEYS, MFA_RECOVERY_KEYS\nThis Worker does not exist yet, so secrets cannot be set in advance with `wrangler secret put`.';
const UPLOAD = 'PUT /accounts/<account>/workers/scripts/dar-alwaqar-api';

describe('bareDeployProblems', () => {
  it('accepts the missing-secrets refusal after exactly the recorded requests', () => {
    expect(bareDeployProblems(REFUSAL, 1, EXPECTED_REQUESTS)).toEqual([]);
  });

  it.each([
    ['a success', REFUSAL, 0, EXPECTED_REQUESTS, 'exit code 0'],
    ['a killed process', REFUSAL, null, EXPECTED_REQUESTS, 'exit code null'],
    ['another error', 'fetch failed', 1, EXPECTED_REQUESTS, 'did not say'],
    [
      'the secrets text alone',
      'The following required secrets have not been set: X',
      1,
      EXPECTED_REQUESTS,
      'does not exist yet',
    ],
    ['an upload', REFUSAL, 1, [...EXPECTED_REQUESTS, UPLOAD], UPLOAD],
    ['a missing request', REFUSAL, 1, EXPECTED_REQUESTS.slice(1), 'other requests'],
    ['no request at all', REFUSAL, 1, [], 'none'],
  ])('refuses %s', (_label, output, code, requests, problem) => {
    expect(bareDeployProblems(output, code, requests).join('\n')).toContain(problem);
  });
});

describe('the stub', () => {
  it('names a request without the account or the query', () => {
    expect(requestLine('GET', '/accounts/0a/workers/scripts/x?y=0a', '0a')).toBe(
      'GET /accounts/<account>/workers/scripts/x',
    );
  });

  it('opens an upload session, and knows no Worker', () => {
    expect(stubAnswer(EXPECTED_REQUESTS[2] ?? '').status).toBe(200);
    for (const line of [EXPECTED_REQUESTS[0] ?? '', EXPECTED_REQUESTS[1] ?? '', UPLOAD]) {
      const { status, body } = stubAnswer(line);
      expect(status).toBe(404);
      expect(body).toContain('10007');
    }
  });
});
