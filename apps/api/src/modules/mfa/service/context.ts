// What every mfa service function needs, built once when the module registers (per isolate): the
// platform deps, the repository, both keyrings (D-091), and the WebAuthn RP ID and origin derived from
// APP_ORIGIN (design §3.4). The keyrings are parsed on first use and kept: the Worker validated them
// at startup, and building the app only to read its routes (the contract) needs no keys.
import { rpIdOf } from '../../../platform/config/schema.ts';
import { type Keyring, parseKeyring } from '../../../platform/crypto/keyring.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { createMfaRepository, type MfaRepository } from '../repository.ts';

export interface MfaContext {
  readonly deps: AppDeps;
  readonly repo: MfaRepository;
  /** AES-256-GCM: seals TOTP secrets. */
  readonly totpKeys: Keyring;
  /** HMAC-SHA-256: recovery and enrolment codes. */
  readonly codeKeys: Keyring;
  /** The one origin a WebAuthn ceremony may come from: APP_ORIGIN exactly. */
  readonly origin: string;
  /** The RP ID: the exact host of APP_ORIGIN. */
  readonly rpId: string;
}

export function createMfaContext(deps: AppDeps): MfaContext {
  let totpKeys: Keyring | undefined;
  let codeKeys: Keyring | undefined;
  return {
    deps,
    repo: createMfaRepository(deps.db),
    get totpKeys() {
      totpKeys ??= parseKeyring(deps.config.mfaTotpKeys, 'aes-gcm');
      return totpKeys;
    },
    get codeKeys() {
      codeKeys ??= parseKeyring(deps.config.mfaRecoveryKeys, 'hmac');
      return codeKeys;
    },
    origin: deps.config.appOrigin,
    rpId: rpIdOf(deps.config.appOrigin),
  };
}
