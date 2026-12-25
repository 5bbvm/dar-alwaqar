// Reading the counts back (T0.8e, D-109): the optional secret's format, and a reader that sends the
// token only to Cloudflare's API and reports failures by status alone. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../config/schema.ts';
import {
  AnalyticsUnavailableError,
  createAnalyticsReader,
  parseAnalyticsAccess,
} from './analytics-reader.ts';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const TOKEN = 'synthetic_token_value_for_tests_only_0123';

describe('parseAnalyticsAccess', () => {
  it('is null while unset or empty', () => {
    expect(parseAnalyticsAccess({})).toBeNull();
    expect(parseAnalyticsAccess({ ANALYTICS_READ: '' })).toBeNull();
    expect(parseAnalyticsAccess(undefined)).toBeNull();
  });

  it('reads the account ID and the token', () => {
    expect(parseAnalyticsAccess({ ANALYTICS_READ: `${ACCOUNT}:${TOKEN}` })).toEqual({
      accountId: ACCOUNT,
      token: TOKEN,
    });
  });

  it.each([
    ['no separator', `${ACCOUNT}${TOKEN}`],
    ['a short account ID', `${ACCOUNT.slice(1)}:${TOKEN}`],
    ['an upper-case account ID', `${ACCOUNT.toUpperCase()}:${TOKEN}`],
    ['a short token', `${ACCOUNT}:short`],
    ['a token with spaces', `${ACCOUNT}:${TOKEN} x`],
    ['a trailing newline', `${ACCOUNT}:${TOKEN}\n`],
    ['not a string', 42],
  ])('refuses %s, without echoing the value', (_name, value) => {
    let thrown: unknown;
    try {
      parseAnalyticsAccess({ ANALYTICS_READ: value });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect(String((thrown as Error).message)).not.toContain(TOKEN);
    expect(JSON.stringify((thrown as ConfigError).issues)).toBe(
      '[{"path":"ANALYTICS_READ","code":"invalid_format"}]',
    );
  });
});

function fakeFetch(answer: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  return { calls, impl };
}

describe('createAnalyticsReader', () => {
  const access = { accountId: ACCOUNT, token: TOKEN };

  it("posts the SQL to the account's endpoint with the token, and returns the rows", async () => {
    const api = fakeFetch(() => Response.json({ meta: [], data: [{ source: 'api', n: '3' }] }));
    const rows = await createAnalyticsReader(access, api.impl).query('SELECT 1');
    expect(rows).toEqual([{ source: 'api', n: '3' }]);
    const [call] = api.calls;
    expect(call?.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/analytics_engine/sql`,
    );
    expect(call?.init.method).toBe('POST');
    expect(call?.init.body).toBe('SELECT 1');
    expect(new Headers(call?.init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [
      'a refusal',
      () => new Response('{"errors":[{"message":"echo of the query"}]}', { status: 403 }),
    ],
    ['a server error', () => new Response('boom', { status: 500 })],
    ['text', () => new Response('not json')],
    ['JSON without rows', () => Response.json({ errors: [] })],
    ['null', () => Response.json(null)],
  ])('fails on %s with the status only', async (_name, answer) => {
    const api = fakeFetch(answer);
    const failure = createAnalyticsReader(access, api.impl).query('SELECT 1');
    await expect(failure).rejects.toBeInstanceOf(AnalyticsUnavailableError);
    await expect(failure).rejects.not.toThrow(/echo|boom|SELECT|synthetic/);
  });

  it('fails when the request does not complete', async () => {
    const api = fakeFetch(() => {
      throw new TypeError('network');
    });
    await expect(createAnalyticsReader(access, api.impl).query('SELECT 1')).rejects.toBeInstanceOf(
      AnalyticsUnavailableError,
    );
  });
});
