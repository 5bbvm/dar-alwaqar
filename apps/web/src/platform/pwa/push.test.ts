// The phone's push address: made, registered, renewed after a change of keys, and forgotten (T3.2, D-144).
import { beforeEach, expect, it, vi } from 'vitest';
import { createApi } from '../api/client.ts';
import { createPush, PUSH_FORGET_TIMEOUT_MS, WORKER_TIMEOUT_MS } from './push.ts';

const KEY = 'BAEC_-8';
const bytes = (key: string) =>
  Uint8Array.from(
    atob(
      key
        .replaceAll('-', '+')
        .replaceAll('_', '/')
        .padEnd(Math.ceil(key.length / 4) * 4, '='),
    ),
    (c) => c.charCodeAt(0),
  ).buffer;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/synthetic';

let calls: string[];
let answers: Record<string, () => Response | Promise<Response>>;
let permission: NotificationPermission | undefined;
let held: PushSubscription | null;

const address = (key: string) =>
  ({
    endpoint: `${ENDPOINT}-${key}`,
    options: { applicationServerKey: bytes(key) },
    unsubscribe: async () => {
      calls.push(`unsubscribe ${key}`);
      held = null;
      return true;
    },
  }) as unknown as PushSubscription;
const pushManager = {
  getSubscription: async () => held,
  subscribe: async ({ userVisibleOnly, applicationServerKey }: PushSubscriptionOptionsInit) => {
    calls.push(`subscribe ${applicationServerKey} ${userVisibleOnly}`);
    held = address(String(applicationServerKey));
    return held;
  },
} as unknown as PushManager;
const problem = (status: number, code: string) =>
  Response.json(
    { status, code },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
const api = createApi('https://app.example', () => undefined, (async (request: Request) => {
  const text = request.method === 'GET' ? '' : ` ${await request.text()}`;
  const name = `${request.method} ${new URL(request.url).pathname}`;
  calls.push(name + text);
  return answers[name]?.() ?? new Response(null, { status: 204 });
}) as typeof fetch);
const make = (ready: () => Promise<{ pushManager: PushManager }> = async () => ({ pushManager })) =>
  createPush({ permission: () => permission, ask: async () => 'granted', ready }, api);
const registers = (key: string) =>
  `POST /api/push/subscriptions ${JSON.stringify({ endpoint: `${ENDPOINT}-${key}`, publicKey: key })}`;

beforeEach(() => {
  calls = [];
  answers = { 'GET /api/push/key': () => Response.json({ publicKey: KEY }) };
  [permission, held] = ['granted', null];
});

it('makes an address for the center’s key and registers it', async () => {
  expect(await make().connect()).toEqual({ kind: 'on' });
  expect(calls).toEqual(['GET /api/push/key', `subscribe ${KEY} true`, registers(KEY)]);
});

it('registers the address it has again, without asking for the key', async () => {
  held = address(KEY);
  expect(await make().connect()).toEqual({ kind: 'on' });
  expect(calls).toEqual([registers(KEY)]);
});

it('gives up an address that was made with an older key, once', async () => {
  held = address('BAEC');
  let refusals = 1;
  answers['POST /api/push/subscriptions'] = () =>
    refusals-- > 0 ? problem(409, 'stale_version') : new Response(null, { status: 204 });
  expect(await make().connect()).toEqual({ kind: 'on' });
  expect(calls).toEqual([
    registers('BAEC'),
    'unsubscribe BAEC',
    'GET /api/push/key',
    `subscribe ${KEY} true`,
    registers(KEY),
  ]);

  calls = [];
  refusals = 9;
  expect(await make().connect()).toMatchObject({ kind: 'failed', failure: { status: 409 } });
  expect(calls.filter((call) => call.startsWith('POST'))).toHaveLength(2);
});

it('leaves a push service that the center does not send to', async () => {
  answers['POST /api/push/subscriptions'] = () => problem(422, 'validation_failed');
  expect(await make().connect()).toEqual({ kind: 'unsupported' });
  expect(held).toBeNull();
});

it('says what failed, and keeps the address for the next start', async () => {
  answers['POST /api/push/subscriptions'] = () => problem(503, 'service_busy');
  expect(await make().connect()).toMatchObject({ kind: 'failed', failure: { status: 503 } });
  expect(held).not.toBeNull();
  held = null;
  answers['GET /api/push/key'] = () => problem(503, 'service_busy');
  expect(await make().connect()).toMatchObject({ kind: 'failed', failure: { status: 503 } });
  expect(held).toBeNull();
});

it('refreshes and forgets only where the phone allows notifications', async () => {
  held = address(KEY);
  for (permission of ['default', 'denied', undefined] as const) {
    make().refresh();
    await make().forget();
  }
  await new Promise((done) => setTimeout(done, 50));
  expect(calls).toEqual([]);
  permission = 'granted';
  make().refresh();
  await vi.waitFor(() => expect(calls).toContain(registers(KEY)));
});

it('forgets the phone on the server and in the browser, also when the server fails', async () => {
  held = address(KEY);
  answers['DELETE /api/push/subscriptions'] = () => problem(503, 'service_busy');
  await make().forget();
  expect(calls).toEqual(
    expect.arrayContaining([
      `DELETE /api/push/subscriptions ${JSON.stringify({ endpoint: `${ENDPOINT}-${KEY}` })}`,
      `unsubscribe ${KEY}`,
    ]),
  );
  calls = [];
  await make().forget();
  expect(calls).toEqual([]);
});

/** An answer that comes when the test says so. */
const later = () => {
  let answer: (response: Response) => void = () => undefined;
  return {
    promise: new Promise<Response>((done) => (answer = done)),
    answer: (r: Response) => answer(r),
  };
};
const pause = () => new Promise((done) => setTimeout(done, 20));

it('forgets at once while a registration still waits for its answer', async () => {
  const slow = later();
  answers['POST /api/push/subscriptions'] = () => slow.promise;
  const push = make();
  push.refresh();
  await vi.waitFor(() => expect(calls).toContain(registers(KEY)));
  await push.forget();
  expect(held).toBeNull();
  expect(calls.slice(-2).sort()).toEqual([
    `DELETE /api/push/subscriptions ${JSON.stringify({ endpoint: `${ENDPOINT}-${KEY}` })}`,
    `unsubscribe ${KEY}`,
  ]);
  // Not even a refusal makes it start anew.
  const before = calls.length;
  slow.answer(problem(409, 'stale_version'));
  await pause();
  expect(calls.slice(before).filter((call) => !call.startsWith('unsubscribe'))).toEqual([]);
  expect(held).toBeNull();
});

it('makes no address after a sign-out, and a new one when the sign-out failed', async () => {
  const slow = later();
  answers['GET /api/push/key'] = () => slow.promise;
  const push = make();
  push.refresh();
  await vi.waitFor(() => expect(calls).toContain('GET /api/push/key'));
  await push.forget();
  slow.answer(Response.json({ publicKey: KEY }));
  await pause();
  expect(calls).toEqual(['GET /api/push/key']);
  answers['GET /api/push/key'] = () => Response.json({ publicKey: KEY });
  expect(await push.connect()).toEqual({ kind: 'on' });
});

it('takes back an address that the browser was still making', async () => {
  let made: () => void = () => undefined;
  const waits = new Promise<void>((done) => (made = done));
  const slow = {
    ...pushManager,
    subscribe: async (options: PushSubscriptionOptionsInit) => {
      await waits;
      return pushManager.subscribe(options);
    },
  } as PushManager;
  const push = make(async () => ({ pushManager: slow }));
  push.refresh();
  await vi.waitFor(() => expect(calls).toContain('GET /api/push/key'));
  await pause();
  await push.forget();
  made();
  await pause();
  expect(held).toBeNull();
  expect(calls).not.toContain(registers(KEY));
});

it('never holds up a sign-out, and gives up on a worker that does not start', async () => {
  vi.useFakeTimers();
  try {
    const push = make(() => new Promise(() => undefined));
    const connected = push.connect().catch(() => 'gave up');
    await vi.advanceTimersByTimeAsync(WORKER_TIMEOUT_MS);
    expect(await connected).toBe('gave up');
    const forgotten = push.forget();
    await vi.advanceTimersByTimeAsync(PUSH_FORGET_TIMEOUT_MS);
    expect(await forgotten).toBeUndefined();
    // Nothing stays blocked behind it.
    const again = push.connect().catch(() => 'gave up again');
    await vi.advanceTimersByTimeAsync(WORKER_TIMEOUT_MS);
    expect(await again).toBe('gave up again');
  } finally {
    vi.useRealTimers();
  }
});
