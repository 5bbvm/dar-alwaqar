// The staging smoke suite (D-104 answers 4 and 22, D-106): plain requests through Cloudflare Access
// as the synthetic CI admin. No browser and no dependency, so nothing but this folder and Node runs
// next to the smoke credentials. Messages hold only fixed names, statuses and problem codes.
import { sha256 } from './artifact.ts';
import {
  apiProblems,
  modeProblems,
  type Observed,
  PROTECTED_PATH,
  pageProblems,
  problemCode,
  settledPage,
  sleep,
} from './smoke.ts';
import type { ServiceMode } from './target.ts';
import { totpAt } from './totp.ts';

export interface SmokeCredentials {
  readonly accessId: string;
  readonly accessSecret: string;
  readonly loginCode: string;
  readonly password: string;
  readonly totpSecret: string;
}

/** Each credential's environment variable and shape. A refusal names only the variable. */
const VARIABLES: Readonly<Record<keyof SmokeCredentials, readonly [string, RegExp]>> = {
  accessId: ['SMOKE_ACCESS_ID', /^[0-9a-f]{32}\.access$/],
  // Cloudflare's format since 2026-08-26, or the 64 hex digits of an older secret.
  accessSecret: ['SMOKE_ACCESS_SECRET', /^(?:cfast_[A-Za-z0-9_-]{48}|[0-9a-f]{64})$/],
  loginCode: ['SMOKE_LOGIN_CODE', /^[0-9]{8}$/],
  password: ['SMOKE_PASSWORD', /^.{8,128}$/u],
  totpSecret: ['SMOKE_TOTP_SECRET', /^[A-Z2-7]{32}$/],
};

export class SmokeError extends Error {
  override readonly name = 'SmokeError';
}

export function readCredentials(env: NodeJS.ProcessEnv): SmokeCredentials {
  const read = (key: keyof SmokeCredentials): string => {
    const [variable, shape] = VARIABLES[key];
    const value = env[variable] ?? '';
    if (!shape.test(value)) throw new SmokeError(`${variable} is missing or has the wrong shape`);
    return value;
  };
  return {
    accessId: read('accessId'),
    accessSecret: read('accessSecret'),
    loginCode: read('loginCode'),
    password: read('password'),
    totpSecret: read('totpSecret'),
  };
}

/** `data-fixes/staging/0001_synthetic_member.sql`: a person with an account and no role. */
export const SYNTHETIC_MEMBER_ID = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01';
const SESSION = '__Host-session';
const STEP = '__Host-mfa';
/** Each cookie's exact protection; the second-factor step's is stricter (T0.5b). */
const COOKIE_ATTRIBUTES = {
  [SESSION]: ['HttpOnly', 'Path=/', 'SameSite=Lax', 'Secure'],
  [STEP]: ['HttpOnly', 'Path=/', 'SameSite=Strict', 'Secure'],
} as const;
const TIMEOUT_MS = 15_000;

interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: Uint8Array;
}

export interface SuiteOptions {
  readonly origin: string;
  /** The checkout's mode. Closed: only the 503 and the page are checked, with no sign-in (D-107). */
  readonly serviceMode: ServiceMode;
  readonly credentials: SmokeCredentials;
  /** The `/*` rule of `_headers`, and the build's index.html hash from the deploy manifest. */
  readonly pageHeaders: Readonly<Record<string, string>>;
  readonly indexSha256: string;
  readonly report: (line: string) => void;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly pause?: (ms: number) => Promise<unknown>;
}

const observed = (answer: Answer): Observed => ({
  status: answer.status,
  headers: Object.fromEntries(answer.headers),
});

export async function runStagingSuite(options: SuiteOptions): Promise<void> {
  const { origin, credentials, report } = options;
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const pause = options.pause ?? sleep;
  const cookies = new Map<string, string>();

  /** One request to the origin itself. Redirects are never followed, so the token never leaves it. */
  async function request(
    what: string,
    path: string,
    init: { method?: 'POST'; body?: unknown; anonymous?: boolean } = {},
  ): Promise<Answer> {
    const headers: Record<string, string> = {
      'cf-access-client-id': credentials.accessId,
      'cf-access-client-secret': credentials.accessSecret,
      'user-agent': 'dar-alwaqar-staging-smoke',
    };
    if (init.method === 'POST') headers['origin'] = origin;
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    if (init.anonymous !== true && cookies.size > 0) {
      headers['cookie'] = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    }
    let answer: Answer;
    try {
      const response = await send(`${origin}${path}`, {
        method: init.method ?? 'GET',
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      answer = {
        status: response.status,
        headers: response.headers,
        body: new Uint8Array(await response.arrayBuffer()),
      };
    } catch {
      throw new SmokeError(`${what}: the request failed`);
    }
    if (answer.status >= 300 && answer.status < 400) {
      throw new SmokeError(`${what}: redirected; Cloudflare Access refused the service token`);
    }
    return answer;
  }

  const expectStatus = (what: string, answer: Answer, status: number, code?: string): void => {
    const actual =
      answer.status >= 400 ? `${answer.status} ${problemCode(answer.body)}` : answer.status;
    if (answer.status !== status || (code !== undefined && problemCode(answer.body) !== code)) {
      const wanted = code === undefined ? status : `${status} ${code}`;
      throw new SmokeError(`${what}: answered ${actual}, not ${wanted}`);
    }
  };

  /** Keeps one of the app's two cookies, after checking its attributes. Access's own are ignored. */
  const keep = (what: string, answer: Answer, name: typeof SESSION | typeof STEP): void => {
    const line = answer.headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`));
    const [pair = '', ...attributes] = (line ?? '').split(/;\s*/);
    const value = pair.slice(name.length + 1);
    if (value === '') throw new SmokeError(`${what}: ${name} was not set`);
    // Kept before it is judged, so that a session with wrong attributes is still signed out.
    cookies.set(name, value);
    const missing = COOKIE_ATTRIBUTES[name].filter((attribute) => !attributes.includes(attribute));
    if (missing.length > 0 || attributes.some((attribute) => /^domain=/i.test(attribute))) {
      throw new SmokeError(`${what}: ${name} has the wrong attributes`);
    }
  };

  const failOn = (problems: readonly string[]): void => {
    if (problems.length > 0) throw new SmokeError(problems.join('; '));
  };
  const resetMember = (what: string, anonymous: boolean): Promise<Answer> =>
    request(what, '/api/admin/mfa/reset', {
      method: 'POST',
      body: { personId: SYNTHETIC_MEMBER_ID },
      anonymous,
    });

  const checkHealth = async (): Promise<void> =>
    failOn(apiProblems(observed(await request('health', '/api/health'))));
  await checkHealth();
  report('ok: health and the API headers');

  let older = false;
  for (const path of ['/', '/smoke/unknown/route']) {
    const { problems, waited } = await settledPage(async () => {
      const page = await request('page', path);
      return pageProblems(
        observed(page),
        options.pageHeaders,
        sha256(page.body),
        options.indexSha256,
      );
    }, pause);
    if (waited > 0) report(`${path}: the page was wrong at first: ${waited} more tries`);
    failOn(problems);
    older ||= waited > 0;
  }
  // The first answer may have been the older version's.
  if (older) await checkHealth();
  report("ok: the page and the fallback are the build's own, with every security header");

  // D-101 item 9: recorded so that a change in the platform's answer is noticed.
  const missing = await request('missing asset', '/assets/missing-0000.js');
  expectStatus('missing asset', missing, 200);
  if (!(missing.headers.get('content-type') ?? '').startsWith('text/html')) {
    throw new SmokeError('missing asset: not answered with the not-found page');
  }
  report('ok: a missing asset gets the not-found page');

  const guarded = await request('service mode', PROTECTED_PATH);
  failOn(modeProblems(options.serviceMode, guarded.status, guarded.body));
  report(`ok: the service is ${options.serviceMode}`);
  if (options.serviceMode === 'closed') return;

  // The control for the last check: without a session the same request stops at authentication.
  expectStatus(
    'reset without a session',
    await resetMember('reset without a session', true),
    401,
    'unauthenticated',
  );
  report('ok: the peer reset needs a session');

  const { loginCode, password, totpSecret } = credentials;
  const login = await request('sign-in', '/api/auth/login', {
    method: 'POST',
    body: { code: loginCode, password },
  });
  expectStatus('sign-in', login, 202);
  keep('sign-in', login, STEP);
  try {
    const second = await request('second factor', '/api/auth/mfa/totp', {
      method: 'POST',
      body: { code: totpAt(totpSecret, now()) },
    });
    expectStatus('second factor', second, 200);
    keep('second factor', second, SESSION);
    cookies.delete(STEP);
    report('ok: sign-in with the password and the app code');

    expectStatus('session', await request('session', '/api/auth/me'), 200);
    // D-095: the refusal comes from the remote database's own constraint error. A 500 here means its
    // text differs from the one the API recognises.
    expectStatus(
      'reset of a member with no role',
      await resetMember('reset of a member with no role', false),
      404,
      'not_found',
    );
    report('ok: the guarded batch is refused with its designed answer');
  } catch (error) {
    // Leave no session open, and report the first failure, not this one.
    await request('sign-out', '/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    throw error;
  }
  expectStatus('sign-out', await request('sign-out', '/api/auth/logout', { method: 'POST' }), 204);
  expectStatus(
    'session after sign-out',
    await request('session after sign-out', '/api/auth/me'),
    401,
    'unauthenticated',
  );
  report('ok: sign-out ends the session');
}
