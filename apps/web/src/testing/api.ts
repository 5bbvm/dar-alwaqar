// Fakes for the API in component tests. Every step call answers "offline" unless the test says
// otherwise, so a screen that makes an unexpected call fails visibly, never silently succeeds.

import type { Role } from '@dar-alwaqar/shared';
import { vi } from 'vitest';
import type {
  AdminList,
  Api,
  ApiResult,
  CurrentUser,
  EnrolProgress,
  EnrolStep,
  LatestBackup,
  LoginResult,
  NoticePage,
  NoticesSeen,
  PasskeyAssertionJson,
  PasskeyCreationOptionsJson,
  PasskeyRegistrationJson,
  PasskeyRequestOptionsJson,
  PeerReset,
  TotpEnrolment,
} from '../platform/api/client.ts';

export const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });

export const offline = <T>(): ApiResult<T> => ({ ok: false, failure: { kind: 'network' } });

export const REQUEST_ID = 'r'.repeat(32);

/** A problem answer with a code, as the wrapper builds it. */
export const problem = <T>(
  status: number,
  code: string,
  retryAfterSeconds?: number,
): ApiResult<T> => ({
  ok: false,
  failure: {
    kind: 'problem',
    status,
    code: code as never,
    requestId: REQUEST_ID,
    retryAfterSeconds,
    issues: [],
  },
});

export const ADMIN: CurrentUser = {
  personId: 'a'.repeat(32),
  fullName: null,
  gender: null,
  activeRole: 'admin',
  roles: ['admin'],
  mustChangePassword: false,
};

/** Synthetic WebAuthn options, base64url throughout. */
export const REQUEST_OPTIONS: PasskeyRequestOptionsJson = {
  challenge: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
  rpId: 'localhost',
  allowCredentials: [{ type: 'public-key', id: 'Y3JlZA', transports: ['internal'] }],
  userVerification: 'required',
  timeout: 60000,
};

export const CREATION_OPTIONS: PasskeyCreationOptionsJson = {
  challenge: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
  rp: { id: 'localhost', name: 'Dar' },
  user: { id: 'dXNlcg', name: 'admin', displayName: 'admin' },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  excludeCredentials: [{ type: 'public-key', id: 'Y3JlZA' }],
  authenticatorSelection: { residentKey: 'discouraged', userVerification: 'required' },
  attestation: 'none',
  timeout: 60000,
};

export const TOTP: TotpEnrolment = {
  secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  uri: 'otpauth://totp/Dar:admin?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Dar',
};

/** Ten synthetic codes of 26 Crockford characters, all different, unformatted. */
export const PLAIN_CODES: readonly string[] = Array.from({ length: 10 }, (_, index) =>
  `${String(index).padStart(2, '0')}ABCDEFGHJKMNPQRSTVWXYZ1234`.slice(0, 26),
);

/** The same codes as the API sends them: five hyphen-separated groups (5, 5, 5, 5, 6). */
export const RECOVERY_CODES: readonly string[] = PLAIN_CODES.map((code) =>
  [0, 5, 10, 15, 20]
    .map((start, index) => code.slice(start, index === 4 ? 26 : start + 5))
    .join('-'),
);

/** A fake of every second-factor call; each one answers offline until a test sets it. */
export function fakeStepApi() {
  return {
    mfaTotp: vi.fn(async (_code: string) => offline<CurrentUser>()),
    mfaPasskeyOptions: vi.fn(async () => offline<PasskeyRequestOptionsJson>()),
    mfaPasskey: vi.fn(async (_credential: PasskeyAssertionJson) => offline<CurrentUser>()),
    mfaCode: vi.fn(async (_code: string) => offline<EnrolStep>()),
    enrolTotp: vi.fn(async () => offline<TotpEnrolment>()),
    enrolTotpConfirm: vi.fn(async (_code: string) => offline<EnrolProgress>()),
    enrolPasskeyOptions: vi.fn(async () => offline<PasskeyCreationOptionsJson>()),
    enrolPasskey: vi.fn(async (_credential: PasskeyRegistrationJson) => offline<EnrolProgress>()),
  };
}

const bytes = (...values: number[]): ArrayBuffer => new Uint8Array(values).buffer;

/** A credential as a browser's `create()` returns it. */
export const createdCredential = () => ({
  type: 'public-key',
  id: 'AQID',
  rawId: bytes(1, 2, 3),
  authenticatorAttachment: 'platform',
  response: {
    clientDataJSON: bytes(4, 5),
    attestationObject: bytes(6, 7),
    getTransports: () => ['internal', 'hybrid'],
  },
});

/** A credential as a browser's `get()` returns it. */
export const assertedCredential = () => ({
  type: 'public-key',
  id: 'AQID',
  rawId: bytes(1, 2, 3),
  authenticatorAttachment: 'platform',
  response: {
    clientDataJSON: bytes(4, 5),
    authenticatorData: bytes(8),
    signature: bytes(9),
    userHandle: bytes(10),
  },
});

/** A DOMException-like error, as the browser throws from a ceremony. */
export const ceremonyError = (name: string): Error => Object.assign(new Error(name), { name });

/** A fake `navigator.credentials`. */
export function fakeCredentials() {
  return {
    create: vi.fn(
      async (_options: CredentialCreationOptions): Promise<unknown> => createdCredential(),
    ),
    get: vi.fn(
      async (_options: CredentialRequestOptions): Promise<unknown> => assertedCredential(),
    ),
  };
}

/** A fake of the whole API for layout tests; every call answers offline until a test sets it. */
export function fakeApi() {
  return {
    ...fakeStepApi(),
    // A role's own calls: a test that needs one gives `createApi(...).request` over a fake fetch.
    request: (async () => offline()) as Api['request'],
    login: vi.fn(async (_code: string, _password: string) => offline<LoginResult>()),
    logout: vi.fn(async () => offline<null>()),
    me: vi.fn(async () => offline<CurrentUser>()),
    changePassword: vi.fn(async (_password: string) => offline<CurrentUser>()),
    reauth: vi.fn(async (_password: string) => offline<CurrentUser>()),
    switchRole: vi.fn(async (_role: Role) => offline<CurrentUser>()),
    admins: vi.fn(async () => offline<AdminList>()),
    notices: vi.fn(async () => offline<NoticePage>()),
    noticesSeen: vi.fn(async (_upToId: number) => offline<NoticesSeen>()),
    peerReset: vi.fn(async (_personId: string) => offline<PeerReset>()),
    latestBackup: vi.fn(async () => offline<LatestBackup>()),
    downloadBackup: vi.fn(async (_key: string, _signal?: AbortSignal) => offline<Blob>()),
  } satisfies Api;
}
