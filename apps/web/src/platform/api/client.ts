// The one wrapper around the generated API client (D-100). Same origin only, never cached, with a
// timeout; every failure becomes a typed value, so no screen handles raw responses or exceptions.
import { type ApiClient, type components, createApiClient } from '@dar-alwaqar/api-client';
import type { PasswordIssueCode, ProblemCode, Role } from '@dar-alwaqar/shared';
import { asPasswordIssueCode, asProblemCode } from '../i18n/strings.ts';

export type CurrentUser = components['schemas']['CurrentUser'];

export type ApiFailure =
  | {
      readonly kind: 'problem';
      readonly status: number;
      /** Undefined for a code this client does not know (a newer server): show the generic text. */
      readonly code: ProblemCode | undefined;
      readonly requestId: string | undefined;
      readonly retryAfterSeconds: number | undefined;
      readonly issues: readonly PasswordIssueCode[];
    }
  /** Offline, a timeout, or a response that is not the API's (a proxy page, a broken body). */
  | { readonly kind: 'network' };

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly failure: ApiFailure };

export const REQUEST_TIMEOUT_MS = 15_000;

/** Called for answers that change the session everywhere: it ended, or a password change is due. */
export type SessionSignal = 'unauthenticated' | 'password_change_required';

interface RawResult {
  readonly data?: unknown;
  readonly error?: unknown;
  readonly response: Response;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function parseRetryAfter(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (header === null || !/^\d{1,6}$/.test(header)) return undefined;
  return Number(header);
}

export function toFailure(response: Response, body: unknown): ApiFailure {
  if (!isRecord(body) || typeof body['status'] !== 'number') return { kind: 'network' };
  const issues = Array.isArray(body['issues'])
    ? body['issues'].flatMap((issue) => {
        const code = isRecord(issue) ? asPasswordIssueCode(issue['code']) : undefined;
        return code === undefined ? [] : [code];
      })
    : [];
  return {
    kind: 'problem',
    status: response.status,
    code: asProblemCode(body['code']),
    requestId: typeof body['requestId'] === 'string' ? body['requestId'] : undefined,
    retryAfterSeconds: parseRetryAfter(response),
    issues,
  };
}

export interface Api {
  readonly login: (code: string, password: string) => Promise<ApiResult<CurrentUser>>;
  readonly logout: () => Promise<ApiResult<null>>;
  readonly me: () => Promise<ApiResult<CurrentUser>>;
  readonly changePassword: (newPassword: string) => Promise<ApiResult<CurrentUser>>;
  readonly reauth: (password: string) => Promise<ApiResult<CurrentUser>>;
  readonly switchRole: (role: Role) => Promise<ApiResult<CurrentUser>>;
}

export function createApi(
  origin: string,
  onSignal: (signal: SessionSignal) => void,
  fetchImpl?: typeof fetch,
): Api {
  const client: ApiClient = createApiClient(origin, fetchImpl);
  const init = () =>
    ({ cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }) as const;

  /** Sends a request; `read` turns a 2xx response into the result's data. */
  async function call<T>(
    send: () => Promise<RawResult>,
    read: (raw: RawResult) => T | undefined,
  ): Promise<ApiResult<T>> {
    let raw: RawResult;
    try {
      raw = await send();
    } catch {
      return { ok: false, failure: { kind: 'network' } };
    }
    if (raw.response.ok) {
      const data = read(raw);
      return data === undefined ? { ok: false, failure: { kind: 'network' } } : { ok: true, data };
    }
    const failure = toFailure(raw.response, raw.error);
    if (failure.kind === 'problem') {
      if (failure.code === 'unauthenticated') onSignal('unauthenticated');
      if (failure.code === 'password_change_required') onSignal('password_change_required');
    }
    return { ok: false, failure };
  }
  // The generated types already describe the 2xx body; a missing body is treated as a failure.
  const user = (raw: RawResult) => raw.data as CurrentUser | undefined;
  const empty = () => null;

  return {
    login: (code, password) =>
      call(() => client.POST('/api/auth/login', { ...init(), body: { code, password } }), user),
    logout: () => call(() => client.POST('/api/auth/logout', init()), empty),
    me: () => call(() => client.GET('/api/auth/me', init()), user),
    changePassword: (newPassword) =>
      call(() => client.POST('/api/auth/password', { ...init(), body: { newPassword } }), user),
    reauth: (password) =>
      call(() => client.POST('/api/auth/reauth', { ...init(), body: { password } }), user),
    switchRole: (role) =>
      call(() => client.POST('/api/auth/role', { ...init(), body: { role } }), user),
  };
}
