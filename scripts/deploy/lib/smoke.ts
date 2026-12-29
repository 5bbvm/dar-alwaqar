// The post-deploy smoke check (T0.8a plan §3.3 step 5): the health route answers, the security headers
// arrive with their exact values, and `index.html` is byte-identical to the build (nothing was injected
// at the edge, so the CSP and Trusted Types still describe the page). Production's deploy
// uses it directly, and staging's smoke suite (staging-suite.ts) builds on it.
import { sha256 } from './artifact.ts';

/** The API's own headers that must arrive on `/api/health` (platform/http/security-headers.ts). */
export const API_HEADERS: Readonly<Record<string, string>> = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};
/** The API's CSP starts with this; the rest is checked by the API's own tests. */
export const API_CSP_PREFIX = "default-src 'none'";

/** A protected route, and what it answers without a session in each mode (D-107). */
export const PROTECTED_PATH = '/api/auth/me';
export const MODE_ANSWERS = {
  open: { status: 401, code: 'unauthenticated' },
  closed: { status: 503, code: 'service_unavailable' },
} as const;

/** The problem code of an API refusal, or a fixed word: a response never reaches the output as is. */
export function problemCode(body: Uint8Array): string {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as { code?: unknown } | null;
    const code = parsed?.code;
    return typeof code === 'string' && /^[a-z_]{1,40}$/.test(code) ? code : 'no code';
  } catch {
    return 'no code';
  }
}

/** The live app must be in the mode of the checkout: open, or closed while a restore is finished. */
export function modeProblems(
  mode: keyof typeof MODE_ANSWERS,
  status: number,
  body: Uint8Array,
): string[] {
  const expected = MODE_ANSWERS[mode];
  const code = problemCode(body);
  if (status === expected.status && code === expected.code) return [];
  return [
    `${PROTECTED_PATH} answered ${status} ${code}, not ${expected.status} ${expected.code} (the service should be ${mode})`,
  ];
}

export interface Answer {
  readonly status: number;
  readonly body: Uint8Array;
}

/**
 * What the live app says about its mode, asked up to three times: a lost request must not hide that
 * it is closed. `unknown` is any other answer, or none.
 */
export async function liveMode(
  ask: () => Promise<Answer>,
  pause: () => Promise<void>,
): Promise<'open' | 'closed' | 'unknown'> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await pause();
    try {
      const { status, body } = await ask();
      for (const mode of ['open', 'closed'] as const) {
        if (modeProblems(mode, status, body).length === 0) return mode;
      }
    } catch {
      // No answer: ask again.
    }
  }
  return 'unknown';
}

const PAGE_TRIES = 7;
const PAGE_PAUSE_MS = 10_000;
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Right after a deploy, Cloudflare may still serve the version before it: a page with problems is asked for
 * again, for a minute. The last answer is judged as strictly as ever, so a page that stays wrong still fails.
 * `waited` counts the extra tries, for the log: the only sign of a page that is wrong some of the time.
 */
export async function settledPage(
  check: () => Promise<readonly string[]>,
  pause: (ms: number) => Promise<unknown>,
): Promise<{ readonly problems: readonly string[]; readonly waited: number }> {
  let problems = await check();
  let waited = 0;
  while (problems.length > 0 && waited < PAGE_TRIES - 1) {
    await pause(PAGE_PAUSE_MS);
    waited += 1;
    problems = await check();
  }
  return { problems, waited };
}

/** The headers the `/*` rule of `apps/web/public/_headers` sets, lower-cased, in file order. */
export function pageHeaders(headersFile: string): Record<string, string> {
  const result: Record<string, string> = {};
  let inRoot = false;
  for (const raw of headersFile.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      inRoot = raw.trim() === '/*';
      continue;
    }
    if (!inRoot) continue;
    const line = raw.trim();
    if (line.startsWith('!')) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) throw new Error('a header line in the /* rule has no name');
    result[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  if (Object.keys(result).length === 0) throw new Error('the /* rule sets no headers');
  return result;
}

export interface Observed {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | null>>;
}

/** Problems with one response against the expected headers; names only, never values. */
export function headerProblems(
  what: string,
  observed: Observed,
  expected: Readonly<Record<string, string>>,
): string[] {
  const problems: string[] = [];
  if (observed.status !== 200) problems.push(`${what} answered ${observed.status}, not 200`);
  for (const [name, value] of Object.entries(expected)) {
    if (observed.headers[name] !== value)
      problems.push(`${what}: header ${name} is missing or differs`);
  }
  return problems;
}

export function apiProblems(observed: Observed): string[] {
  const problems = headerProblems('/api/health', observed, API_HEADERS);
  if (!(observed.headers['content-security-policy'] ?? '').startsWith(API_CSP_PREFIX)) {
    problems.push('/api/health: header content-security-policy is missing or differs');
  }
  return problems;
}

/** `GET /` must return the build's own index.html, byte for byte, unless `expectedSha256` is null. */
export function pageProblems(
  observed: Observed,
  expectedHeaders: Readonly<Record<string, string>>,
  bodySha256: string,
  expectedSha256: string | null,
): string[] {
  const problems = headerProblems('/', observed, expectedHeaders);
  if (expectedSha256 !== null && bodySha256 !== expectedSha256) {
    problems.push(
      '/: index.html differs from the build (an older version is still served, or something was injected at the edge)',
    );
  }
  return problems;
}

/**
 * The whole check after a deploy or a rollback. The page goes first: until it is this build's own, the API's
 * answers may still be the older version's, and would say nothing about the new one.
 */
export async function releaseProblems({
  get,
  pause,
  serviceMode,
  headers,
  indexSha256,
}: {
  readonly get: (
    path: string,
  ) => Promise<{ readonly observed: Observed; readonly body: Uint8Array }>;
  readonly pause: (ms: number) => Promise<unknown>;
  readonly serviceMode: keyof typeof MODE_ANSWERS;
  readonly headers: Readonly<Record<string, string>>;
  /** Null after a rollback, whose older page has another hash. */
  readonly indexSha256: string | null;
}): Promise<{ readonly problems: readonly string[]; readonly waited: number }> {
  const { problems, waited } = await settledPage(async () => {
    const page = await get('/');
    return pageProblems(page.observed, headers, sha256(page.body), indexSha256);
  }, pause);
  const health = await get('/api/health');
  const guarded = await get(PROTECTED_PATH);
  return {
    problems: [
      ...apiProblems(health.observed),
      ...modeProblems(serviceMode, guarded.observed.status, guarded.body),
      ...problems,
    ],
    waited,
  };
}
