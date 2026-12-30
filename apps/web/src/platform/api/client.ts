// The one wrapper around the generated API client (D-100). Same origin only, never cached, with a
// timeout; every failure becomes a typed value, so no screen handles raw responses or exceptions.
import { type ApiClient, type components, createApiClient } from '@dar-alwaqar/api-client';
import type { PasswordIssueCode, ProblemCode, Role } from '@dar-alwaqar/shared';
import { asPasswordIssueCode, asProblemCode } from '../i18n/strings.ts';

export type CurrentUser = components['schemas']['CurrentUser'];

/** A second-factor step opened at login (T0.5b): what can complete it, or what to set up. */
export type PendingStep = components['schemas']['PendingLogin'];
/** The login answer: 200 is a user, 202 is a step (T0.7b). Decided by the status, never the body. */
export type LoginResult =
  | { readonly kind: 'user'; readonly user: CurrentUser }
  | { readonly kind: 'step'; readonly step: PendingStep };

export type EnrolStep = components['schemas']['MfaEnrolStep'];
export type EnrolProgress = components['schemas']['MfaEnrolProgress'];
export type TotpEnrolment = components['schemas']['TotpEnrolment'];
export type PasskeyRequestOptionsJson = components['schemas']['PasskeyRequestOptions'];
export type PasskeyCreationOptionsJson = components['schemas']['PasskeyCreationOptions'];
export type PasskeyAssertionJson = components['schemas']['PasskeyAssertionRequest']['credential'];
export type PasskeyRegistrationJson =
  components['schemas']['PasskeyRegistrationRequest']['credential'];

// The signed-in admin's security screens (T0.7b).
export type AdminList = components['schemas']['AdminList'];
export type NoticePage = components['schemas']['SecurityNoticePage'];
export type SecurityNotice = NoticePage['notices'][number];
export type PeerReset = components['schemas']['MfaPeerReset'];
export type NoticesSeen = components['schemas']['SecurityNoticesSeen'];
/** The reports' bodies (D-109): typed from the contract, so the closed lists cannot drift apart. */
export type ErrorReport = components['schemas']['ErrorReport'];
export type VitalsReport = components['schemas']['VitalsReport'];
export type LatestBackup = components['schemas']['LatestBackup'];
/** The contract's bodies, for the calls a role's own screens make through `request` (D-124). */
export type Schemas = components['schemas'];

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
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly failure: ApiFailure };

export const REQUEST_TIMEOUT_MS = 15_000;
/** A backup may reach 60 MB after two years, over mobile data (D-130); the sheet can end it sooner. */
export const DOWNLOAD_TIMEOUT_MS = 600_000;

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

/** Sends one call of the contract; `init` holds the wrapper's cache and timeout settings. */
export type SendRequest<T> = (
  client: ApiClient,
  init: { readonly cache: 'no-store'; readonly signal: AbortSignal },
) => Promise<{ data?: T | undefined; error?: unknown; response: Response }>;

export interface Api {
  /**
   * One call of a role's own screens, which name its path in the role's folder, so no other role
   * downloads it (D-124). `T` is the 2xx body, which must match the path's; null for a 204.
   */
  readonly request: <T>(send: SendRequest<T>) => Promise<ApiResult<T>>;
  readonly login: (code: string, password: string) => Promise<ApiResult<LoginResult>>;
  readonly logout: () => Promise<ApiResult<null>>;
  readonly me: () => Promise<ApiResult<CurrentUser>>;
  readonly changePassword: (newPassword: string) => Promise<ApiResult<CurrentUser>>;
  readonly reauth: (password: string) => Promise<ApiResult<CurrentUser>>;
  readonly switchRole: (role: Role) => Promise<ApiResult<CurrentUser>>;
  // The second-factor step (T0.7b). A 401 here means the step ended, not a session: these never
  // raise the session signal, so the step screens can say what happened themselves.
  readonly mfaTotp: (code: string) => Promise<ApiResult<CurrentUser>>;
  readonly mfaPasskeyOptions: () => Promise<ApiResult<PasskeyRequestOptionsJson>>;
  readonly mfaPasskey: (credential: PasskeyAssertionJson) => Promise<ApiResult<CurrentUser>>;
  readonly mfaCode: (code: string) => Promise<ApiResult<EnrolStep>>;
  readonly enrolTotp: () => Promise<ApiResult<TotpEnrolment>>;
  readonly enrolTotpConfirm: (code: string) => Promise<ApiResult<EnrolProgress>>;
  readonly enrolPasskeyOptions: () => Promise<ApiResult<PasskeyCreationOptionsJson>>;
  readonly enrolPasskey: (credential: PasskeyRegistrationJson) => Promise<ApiResult<EnrolProgress>>;
  // The signed-in admin's security screens (T0.7b): ordinary session calls.
  readonly admins: () => Promise<ApiResult<AdminList>>;
  readonly notices: () => Promise<ApiResult<NoticePage>>;
  readonly noticesSeen: (upToId: number) => Promise<ApiResult<NoticesSeen>>;
  readonly peerReset: (personId: string) => Promise<ApiResult<PeerReset>>;
  readonly latestBackup: () => Promise<ApiResult<LatestBackup>>;
  /** The encrypted file itself, whole: a transfer that breaks off is a failure. */
  readonly downloadBackup: (key: string, signal?: AbortSignal) => Promise<ApiResult<Blob>>;
}

/** A timeout, ended early by the caller's signal (AbortSignal.any is too recent for older phones). */
function withTimeout(timeoutMs: number, cancel?: AbortSignal): AbortSignal {
  if (cancel === undefined) return AbortSignal.timeout(timeoutMs);
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('The request timed out.', 'TimeoutError')),
    timeoutMs,
  );
  const stop = () => {
    clearTimeout(timer);
    controller.abort(cancel.reason);
  };
  if (cancel.aborted) stop();
  else cancel.addEventListener('abort', stop, { once: true });
  return controller.signal;
}

export function createApi(
  origin: string,
  onSignal: (signal: SessionSignal) => void,
  fetchImpl?: typeof fetch,
): Api {
  const client: ApiClient = createApiClient(origin, fetchImpl);
  const init = (timeoutMs = REQUEST_TIMEOUT_MS, cancel?: AbortSignal) =>
    ({ cache: 'no-store', signal: withTimeout(timeoutMs, cancel) }) as const;

  /** Sends a request; `read` turns a 2xx response into the result's data. */
  async function call<T>(
    send: () => Promise<RawResult>,
    read: (raw: RawResult) => T | undefined,
    signals = true,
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
    if (failure.kind === 'problem' && signals) {
      if (failure.code === 'unauthenticated') onSignal('unauthenticated');
      if (failure.code === 'password_change_required') onSignal('password_change_required');
    }
    return { ok: false, failure };
  }
  // The generated types already describe the 2xx body; a missing body is treated as a failure.
  const user = (raw: RawResult) => raw.data as CurrentUser | undefined;
  const body =
    <T>() =>
    (raw: RawResult) =>
      raw.data as T | undefined;
  const empty = () => null;
  /** 202 opens a second-factor step; 200 is a session. Any other 2xx is not an answer we know. */
  const loginResult = (raw: RawResult): LoginResult | undefined => {
    if (raw.data === undefined) return undefined;
    if (raw.response.status === 202) return { kind: 'step', step: raw.data as PendingStep };
    if (raw.response.status === 200) return { kind: 'user', user: raw.data as CurrentUser };
    return undefined;
  };
  /** A step call: same handling, but its 401 never raises the session signal. */
  const step = <T>(send: () => Promise<RawResult>, read: (raw: RawResult) => T | undefined) =>
    call(send, read, false);

  return {
    // 204 has no body: such a path's T is null.
    request: <T>(send: SendRequest<T>) =>
      call(
        () => send(client, init()),
        (raw) => (raw.response.status === 204 ? null : raw.data) as T | undefined,
      ),
    login: (code, password) =>
      call(
        () => client.POST('/api/auth/login', { ...init(), body: { code, password } }),
        loginResult,
      ),
    mfaTotp: (code) =>
      step(() => client.POST('/api/auth/mfa/totp', { ...init(), body: { code } }), user),
    mfaPasskeyOptions: () =>
      step(
        () => client.POST('/api/auth/mfa/passkey/options', init()),
        body<PasskeyRequestOptionsJson>(),
      ),
    mfaPasskey: (credential) =>
      step(() => client.POST('/api/auth/mfa/passkey', { ...init(), body: { credential } }), user),
    mfaCode: (code) =>
      step(
        () => client.POST('/api/auth/mfa/code', { ...init(), body: { code } }),
        body<EnrolStep>(),
      ),
    enrolTotp: () =>
      step(() => client.POST('/api/auth/mfa/enroll/totp', init()), body<TotpEnrolment>()),
    enrolTotpConfirm: (code) =>
      step(
        () => client.POST('/api/auth/mfa/enroll/totp/confirm', { ...init(), body: { code } }),
        body<EnrolProgress>(),
      ),
    enrolPasskeyOptions: () =>
      step(
        () => client.POST('/api/auth/mfa/enroll/passkey/options', init()),
        body<PasskeyCreationOptionsJson>(),
      ),
    enrolPasskey: (credential) =>
      step(
        () => client.POST('/api/auth/mfa/enroll/passkey', { ...init(), body: { credential } }),
        body<EnrolProgress>(),
      ),
    logout: () => call(() => client.POST('/api/auth/logout', init()), empty),
    me: () => call(() => client.GET('/api/auth/me', init()), user),
    changePassword: (newPassword) =>
      call(() => client.POST('/api/auth/password', { ...init(), body: { newPassword } }), user),
    reauth: (password) =>
      call(() => client.POST('/api/auth/reauth', { ...init(), body: { password } }), user),
    switchRole: (role) =>
      call(() => client.POST('/api/auth/role', { ...init(), body: { role } }), user),
    admins: () => call(() => client.GET('/api/admin/admins', init()), body<AdminList>()),
    notices: () => call(() => client.GET('/api/admin/notices', init()), body<NoticePage>()),
    noticesSeen: (upToId) =>
      call(
        () => client.POST('/api/admin/notices/seen', { ...init(), body: { upToId } }),
        body<NoticesSeen>(),
      ),
    peerReset: (personId) =>
      call(
        () => client.POST('/api/admin/mfa/reset', { ...init(), body: { personId } }),
        body<PeerReset>(),
      ),
    latestBackup: () =>
      call(() => client.GET('/api/admin/backups/latest', init()), body<LatestBackup>()),
    downloadBackup: (key, signal) =>
      call(
        () =>
          client.POST('/api/admin/backups/download', {
            ...init(DOWNLOAD_TIMEOUT_MS, signal),
            body: { key },
            parseAs: 'blob',
          }),
        (raw) => (raw.data instanceof Blob ? raw.data : undefined),
      ),
  };
}
