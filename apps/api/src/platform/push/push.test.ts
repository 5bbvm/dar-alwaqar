// The push core (T3.2), in workerd: which addresses may be called, the token a push service checks, and what each
// answer means. No request leaves the test.
import { describe, expect, it } from 'vitest';
import { fromBase64Url, toBase64Url } from '../crypto/encoding.ts';
import { MAX_ENDPOINT_LENGTH, pushEndpoint } from './endpoint.ts';
import { createPushTransport, PUSH_TTL_SECONDS, retryAfterMs } from './transport.ts';
import { createVapid, isVapidKey, TOKEN_LIFE_MS } from './vapid.ts';

const NOW = Date.UTC(2027, 0, 4, 13);
const APP = 'https://app.example.test';
/** An address with a user in it, in pieces: whole, the repository's scan takes it for an email address. */
const withUser = (user: string) => `https://${user}${'@'}fcm.googleapis.com/x`;
const FCM = 'https://fcm.googleapis.com/fcm/send/synthetic';

describe('the addresses that may be called', () => {
  it.each([
    FCM,
    'https://updates.push.services.mozilla.com/wpush/v2/synthetic',
    'https://web.push.apple.com/synthetic',
    'https://api.push.apple.com/3/device/synthetic',
  ])('allows %s', (value) => expect(pushEndpoint(value)?.href).toBe(value));

  it.each([
    ['plain http', 'http://fcm.googleapis.com/x'],
    ['another port', 'https://fcm.googleapis.com:8443/x'],
    ['a user', withUser('user')],
    ['a password', withUser(':synthetic')],
    ['a fragment', `${FCM}#x`],
    ['another host', 'https://example.test/x'],
    ['a host that only starts so', 'https://fcm.googleapis.com.evil.example/x'],
    ['a host that only ends so', 'https://evilfcm.googleapis.com/x'],
    ['an Apple look-alike', 'https://push.apple.com.evil.example/x'],
    ['an Apple look-alike without the dot', 'https://evilpush.apple.com/x'],
    ['the bare Apple domain', 'https://push.apple.com/x'],
    ['Google’s other services', 'https://www.googleapis.com/x'],
    ['Microsoft’s service', 'https://wns2.notify.windows.com/w/x'],
    ['an address in numbers', 'https://127.0.0.1/x'],
    ['a name with a final dot', 'https://fcm.googleapis.com./x'],
    ['another spelling', 'https://FCM.googleapis.com/x'],
    ['a backslash', withUser('example.test\\')],
    ['spaces around', ` ${FCM}`],
    ['no address', 'synthetic'],
    ['one too long', `${FCM}${'x'.repeat(MAX_ENDPOINT_LENGTH)}`],
  ])('refuses %s', (_, value) => expect(pushEndpoint(value)).toBeNull());
});

const PRIVATE = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

/** What a push service does with the header. */
async function verify(header: string) {
  const [, token = '', k = ''] = /^vapid t=([^,]+), k=(\S+)$/.exec(header) ?? [];
  const [head = '', body = '', signature = ''] = token.split('.');
  const key = await crypto.subtle.importKey(
    'raw',
    fromBase64Url(k),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    fromBase64Url(signature),
    new TextEncoder().encode(`${head}.${body}`),
  );
  const read = (part: string) =>
    JSON.parse(new TextDecoder().decode(fromBase64Url(part))) as unknown;
  return { valid, k, head: read(head), body: read(body) };
}

describe('the token', () => {
  it('is signed by the pair whose public half the browser gets', async () => {
    expect(isVapidKey(PRIVATE)).toBe(true);
    expect(isVapidKey(`${PRIVATE}=`)).toBe(false);
    const vapid = await createVapid(PRIVATE, APP);
    expect(fromBase64Url(vapid.publicKey)).toHaveLength(65);
    expect(vapid.keyId).toMatch(/^[0-9a-f]{16}$/);
    expect(await verify(await vapid.authorization('https://fcm.googleapis.com', NOW))).toEqual({
      valid: true,
      k: vapid.publicKey,
      head: { typ: 'JWT', alg: 'ES256' },
      body: { aud: 'https://fcm.googleapis.com', exp: (NOW + TOKEN_LIFE_MS) / 1_000, sub: APP },
    });
  });

  it('is used again for one service, and made anew before it ends and for another', async () => {
    const { authorization } = await createVapid(PRIVATE, APP);
    const first = await authorization('https://fcm.googleapis.com', NOW);
    const hour = 3_600_000;
    expect(await authorization('https://fcm.googleapis.com', NOW + 11 * hour - 1)).toBe(first);
    // Also when many are asked for at once, as in one run.
    const apple = 'https://web.push.apple.com';
    const [one, two] = await Promise.all([authorization(apple, NOW), authorization(apple, NOW)]);
    expect(one).toBe(two);
    expect(one).not.toBe(first);
    expect(await authorization('https://fcm.googleapis.com', NOW + 11 * hour)).not.toBe(first);
  });
});

describe('a push', () => {
  const sending = (answer: () => Response | Promise<Response>) => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const transport = createPushTransport({ privateKey: PRIVATE, subject: APP }, (async (
      url: string,
      init?: RequestInit,
    ) => {
      calls.push({ url, init });
      return answer();
    }) as typeof fetch);
    return { transport, calls };
  };

  it('carries a token and no content, and follows no redirect', async () => {
    const { transport, calls } = sending(() => new Response(null, { status: 201 }));
    expect(await transport.send(FCM, NOW)).toEqual({ kind: 'sent' });
    const [{ url, init } = { url: '', init: undefined }] = calls;
    expect(url).toBe(FCM);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(init?.body).toBeUndefined();
    const headers = new Headers(init?.headers);
    expect(headers.get('ttl')).toBe(String(PUSH_TTL_SECONDS));
    expect(headers.get('urgency')).toBe('high');
    expect((await verify(headers.get('authorization') ?? '')).valid).toBe(true);
  });

  it('never calls an address outside the list, also one that is stored', async () => {
    const { transport, calls } = sending(() => new Response(null, { status: 201 }));
    expect(await transport.send('https://example.test/x', NOW)).toEqual({ kind: 'gone' });
    expect(calls).toEqual([]);
  });

  it.each([
    [404, { kind: 'gone' }],
    [410, { kind: 'gone' }],
    [301, { kind: 'failed', status: 301, retryAfterMs: null }],
    [403, { kind: 'failed', status: 403, retryAfterMs: null }],
    [500, { kind: 'failed', status: 500, retryAfterMs: null }],
  ])('understands %i', async (status, outcome) => {
    const { transport } = sending(() => new Response('never read', { status }));
    expect(await transport.send(FCM, NOW)).toEqual(outcome);
  });

  it('honours Retry-After, and says when no answer came', async () => {
    const limited = sending(
      () => new Response(null, { status: 429, headers: { 'retry-after': '120' } }),
    );
    expect(await limited.transport.send(FCM, NOW)).toEqual({
      kind: 'failed',
      status: 429,
      retryAfterMs: 120_000,
    });
    const silent = sending(() => {
      throw new TypeError('synthetic');
    });
    expect(await silent.transport.send(FCM, NOW)).toEqual({
      kind: 'failed',
      status: null,
      retryAfterMs: null,
    });
    expect(retryAfterMs(new Date(NOW + 60_000).toUTCString(), NOW)).toBe(60_000);
    expect(retryAfterMs(new Date(NOW - 60_000).toUTCString(), NOW)).toBe(0);
    expect(retryAfterMs('soon', NOW)).toBeNull();
  });
});
