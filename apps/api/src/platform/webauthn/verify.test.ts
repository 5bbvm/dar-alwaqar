// The verifier against a software authenticator, ES256 and RS256 (D-091). Test names carry the WebAuthn
// L3 step IDs they cover, so docs/security/webauthn-checklist.md can point at them.
import { describe, expect, it } from 'vitest';
import { encodeCbor } from '../../testing/cbor-encode.ts';
import {
  createSoftAuthenticator,
  type SoftAlgorithm,
  type SoftAuthenticator,
} from '../../testing/webauthn-authenticator.ts';
import { FLAGS } from './authenticator-data.ts';
import { WebAuthnError, type WebAuthnErrorCode } from './errors.ts';
import { type StoredCredential, verifyAssertion, verifyRegistration } from './verify.ts';

const ORIGIN = 'https://app.test';
const RP_ID = 'app.test';
const USER = crypto.getRandomValues(new Uint8Array(16));

const challenge = (): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(32));

async function rejects(promise: Promise<unknown>, code: WebAuthnErrorCode): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof WebAuthnError && error.code === code,
  );
}

const authenticators: Record<SoftAlgorithm, Promise<SoftAuthenticator>> = {
  [-7]: createSoftAuthenticator(-7),
  [-257]: createSoftAuthenticator(-257),
};

describe.each([
  ['ES256', -7],
  ['RS256', -257],
] as const)('%s', (_name, alg) => {
  async function registered(): Promise<{ auth: SoftAuthenticator; stored: StoredCredential }> {
    const auth = await authenticators[alg];
    const c = challenge();
    const reg = await auth.register({ challenge: c, origin: ORIGIN, rpId: RP_ID });
    const result = await verifyRegistration({
      ...reg,
      challenge: c,
      origin: ORIGIN,
      rpId: RP_ID,
    });
    return {
      auth,
      stored: {
        publicKeyBytes: result.publicKeyBytes,
        signCount: result.signCount,
        backupEligible: result.backupEligible,
      },
    };
  }

  describe('registration (§7.1)', () => {
    it('accepts a valid response and returns the credential record (webauthn:L3-7.1-s13, webauthn:L3-7.1-s20, webauthn:L3-7.1-s28)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({ challenge: c, origin: ORIGIN, rpId: RP_ID });
      const result = await verifyRegistration({
        ...reg,
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
      });
      expect(result.alg).toBe(alg);
      expect(result.credentialId).toEqual(auth.credentialId);
      expect(result.publicKeyBytes).toEqual(auth.coseKey);
      expect(result.signCount).toBe(0);
      expect(result.fmt).toBe('none');
      expect(result.backupEligible).toBe(false);
      expect(result.backedUp).toBe(false);
    });

    it('rejects the wrong type (webauthn:L3-7.1-s7)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        clientData: { type: 'webauthn.get' },
      });
      await rejects(
        verifyRegistration({ ...reg, challenge: c, origin: ORIGIN, rpId: RP_ID }),
        'type_mismatch',
      );
    });

    it('rejects an expected challenge shorter than 16 bytes, even if the client echoes it (webauthn:L3-7.1-s8)', async () => {
      const auth = await authenticators[alg];
      for (const short of [new Uint8Array(0), new Uint8Array(15)]) {
        const reg = await auth.register({ challenge: short, origin: ORIGIN, rpId: RP_ID });
        await rejects(
          verifyRegistration({ ...reg, challenge: short, origin: ORIGIN, rpId: RP_ID }),
          'challenge_mismatch',
        );
      }
    });

    it('rejects another challenge (webauthn:L3-7.1-s8)', async () => {
      const auth = await authenticators[alg];
      const reg = await auth.register({ challenge: challenge(), origin: ORIGIN, rpId: RP_ID });
      await rejects(
        verifyRegistration({ ...reg, challenge: challenge(), origin: ORIGIN, rpId: RP_ID }),
        'challenge_mismatch',
      );
    });

    it.each([
      'https://evil.test',
      'https://app.test:443',
      'http://app.test',
      'https://sub.app.test',
      'https://app.test/',
    ])('rejects the origin %s (webauthn:L3-7.1-s9)', async (origin) => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({ challenge: c, origin, rpId: RP_ID });
      await rejects(
        verifyRegistration({ ...reg, challenge: c, origin: ORIGIN, rpId: RP_ID }),
        'origin_mismatch',
      );
    });

    it('rejects crossOrigin true (webauthn:L3-7.1-s10)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        clientData: { crossOrigin: true },
      });
      await rejects(
        verifyRegistration({ ...reg, challenge: c, origin: ORIGIN, rpId: RP_ID }),
        'cross_origin',
      );
    });

    it('rejects any topOrigin (webauthn:L3-7.1-s11)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        clientData: { topOrigin: ORIGIN },
      });
      await rejects(
        verifyRegistration({ ...reg, challenge: c, origin: ORIGIN, rpId: RP_ID }),
        'cross_origin',
      );
    });

    it('rejects another RP ID hash (webauthn:L3-7.1-s14)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({ challenge: c, origin: ORIGIN, rpId: 'evil.test' });
      await rejects(
        verifyRegistration({ ...reg, challenge: c, origin: ORIGIN, rpId: RP_ID }),
        'rp_id_mismatch',
      );
    });

    it('rejects a response without user presence (webauthn:L3-7.1-s15)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        flags: FLAGS.UV | FLAGS.AT,
      });
      await rejects(
        verifyRegistration({ ...reg, challenge: c, origin: ORIGIN, rpId: RP_ID }),
        'user_not_present',
      );
    });

    it('rejects a response without user verification (webauthn:L3-7.1-s16)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        flags: FLAGS.UP | FLAGS.AT,
      });
      await rejects(
        verifyRegistration({ ...reg, challenge: c, origin: ORIGIN, rpId: RP_ID }),
        'user_not_verified',
      );
    });

    it('rejects BS without BE, and records BE and BS (webauthn:L3-7.1-s17)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const bad = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        flags: FLAGS.UP | FLAGS.UV | FLAGS.AT | FLAGS.BS,
      });
      await rejects(
        verifyRegistration({ ...bad, challenge: c, origin: ORIGIN, rpId: RP_ID }),
        'backup_state_invalid',
      );
      const synced = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        flags: FLAGS.UP | FLAGS.UV | FLAGS.AT | FLAGS.BE | FLAGS.BS,
      });
      const result = await verifyRegistration({
        ...synced,
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
      });
      expect([result.backupEligible, result.backedUp]).toEqual([true, true]);
    });

    it('rejects a response without attested credential data', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const assertion = await auth.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID });
      const attestationObject = encodeCbor(
        new Map<string, Uint8Array | string | Map<never, never>>([
          ['fmt', 'none'],
          ['attStmt', new Map<never, never>()],
          ['authData', assertion.authenticatorData],
        ]),
      );
      const clientDataJSON = (await auth.register({ challenge: c, origin: ORIGIN, rpId: RP_ID }))
        .clientDataJSON;
      await rejects(
        verifyRegistration({
          clientDataJSON,
          attestationObject,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'credential_data_missing',
      );
    });

    it('rejects an algorithm that was not offered (webauthn:L3-7.1-s20)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({ challenge: c, origin: ORIGIN, rpId: RP_ID });
      const other = alg === -7 ? -257 : -7;
      await rejects(
        verifyRegistration({
          ...reg,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
          allowedAlgorithms: [other],
        }),
        'algorithm_not_allowed',
      );
    });

    it('accepts any attestation format and ignores its statement (policy: steps 21 to 24 skipped)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        fmt: 'packed',
        attStmt: new Map<string, number | Uint8Array>([
          ['alg', alg],
          ['sig', new Uint8Array(70)],
        ]),
      });
      const result = await verifyRegistration({
        ...reg,
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
      });
      expect(result.fmt).toBe('packed');
    });

    it('parses and ignores authenticator extensions (webauthn:L3-7.1-s28)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        extensions: new Map([['credProtect', 2]]),
      });
      await expect(
        verifyRegistration({ ...reg, challenge: c, origin: ORIGIN, rpId: RP_ID }),
      ).resolves.toBeDefined();
    });

    it('rejects an attestation object that is not a map, or misses a member (webauthn:L3-7.1-s13)', async () => {
      const auth = await authenticators[alg];
      const c = challenge();
      const reg = await auth.register({ challenge: c, origin: ORIGIN, rpId: RP_ID });
      for (const attestationObject of [
        encodeCbor([1, 2]),
        encodeCbor(new Map([['fmt', 'none']])),
        encodeCbor(
          new Map<string, string | Uint8Array | number>([
            ['fmt', 'none'],
            ['attStmt', 1],
            ['authData', reg.authData],
          ]),
        ),
        encodeCbor(
          new Map<string, string | Uint8Array | Map<never, never>>([
            ['fmt', 'none'],
            ['attStmt', new Map<never, never>()],
            ['authData', 'text'],
          ]),
        ),
      ]) {
        await rejects(
          verifyRegistration({
            clientDataJSON: reg.clientDataJSON,
            attestationObject,
            challenge: c,
            origin: ORIGIN,
            rpId: RP_ID,
          }),
          'attestation_malformed',
        );
      }
    });
  });

  describe('assertion (§7.2)', () => {
    it('accepts a valid assertion over the exact bytes (webauthn:L3-7.2-s7, webauthn:L3-7.2-s20, webauthn:L3-7.2-s21)', async () => {
      const { auth, stored } = await registered();
      const c = challenge();
      const a = await auth.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID, signCount: 5 });
      const result = await verifyAssertion({
        ...a,
        expectedUserHandle: USER,
        credential: stored,
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
      });
      expect(result).toEqual({ signCount: 5, backedUp: false });
    });

    it('checks a user handle when present (webauthn:L3-7.2-s6)', async () => {
      const { auth, stored } = await registered();
      const c = challenge();
      const good = await auth.assert({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        userHandle: USER,
      });
      await expect(
        verifyAssertion({
          ...good,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
      ).resolves.toBeDefined();
      const bad = await auth.assert({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        userHandle: crypto.getRandomValues(new Uint8Array(16)),
      });
      await rejects(
        verifyAssertion({
          ...bad,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'user_handle_mismatch',
      );
    });

    it.each<[string, Record<string, unknown>, WebAuthnErrorCode]>([
      ['the wrong type (webauthn:L3-7.2-s10)', { type: 'webauthn.create' }, 'type_mismatch'],
      ['a missing type (webauthn:L3-7.2-s9)', { type: undefined }, 'client_data_malformed'],
      ['another origin (webauthn:L3-7.2-s12)', { origin: 'https://evil.test' }, 'origin_mismatch'],
      ['crossOrigin true (webauthn:L3-7.2-s13)', { crossOrigin: true }, 'cross_origin'],
      ['a topOrigin (webauthn:L3-7.2-s14)', { topOrigin: 'https://evil.test' }, 'cross_origin'],
    ])('rejects %s', async (_label, clientData, code) => {
      const { auth, stored } = await registered();
      const c = challenge();
      const a = await auth.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID, clientData });
      await rejects(
        verifyAssertion({
          ...a,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        code,
      );
    });

    it('rejects another challenge (webauthn:L3-7.2-s11)', async () => {
      const { auth, stored } = await registered();
      const a = await auth.assert({ challenge: challenge(), origin: ORIGIN, rpId: RP_ID });
      await rejects(
        verifyAssertion({
          ...a,
          expectedUserHandle: USER,
          credential: stored,
          challenge: challenge(),
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'challenge_mismatch',
      );
    });

    it('rejects another RP ID hash (webauthn:L3-7.2-s15)', async () => {
      const { auth, stored } = await registered();
      const c = challenge();
      const a = await auth.assert({ challenge: c, origin: ORIGIN, rpId: 'evil.test' });
      await rejects(
        verifyAssertion({
          ...a,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'rp_id_mismatch',
      );
    });

    it.each<[string, number, WebAuthnErrorCode]>([
      ['no user presence (webauthn:L3-7.2-s16)', FLAGS.UV, 'user_not_present'],
      ['no user verification (webauthn:L3-7.2-s17)', FLAGS.UP, 'user_not_verified'],
      [
        'BS without BE (webauthn:L3-7.2-s18)',
        FLAGS.UP | FLAGS.UV | FLAGS.BS,
        'backup_state_invalid',
      ],
      [
        'BE that changed since registration (webauthn:L3-7.2-s19)',
        FLAGS.UP | FLAGS.UV | FLAGS.BE,
        'backup_eligibility_changed',
      ],
      [
        'attested credential data in an assertion',
        FLAGS.UP | FLAGS.UV | FLAGS.AT,
        'authenticator_data_malformed',
      ],
    ])('rejects %s', async (_label, flags, code) => {
      const { auth, stored } = await registered();
      const c = challenge();
      const a = await auth.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID, flags });
      await rejects(
        verifyAssertion({
          ...a,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        code,
      );
    });

    it('rejects an assertion whose authenticator data carries valid attested credential data', async () => {
      const { auth, stored } = await registered();
      const c = challenge();
      const a = await auth.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID });
      // Well-formed registration authData (AT set, a full credential), replayed as an assertion.
      const reg = await auth.register({ challenge: c, origin: ORIGIN, rpId: RP_ID });
      await rejects(
        verifyAssertion({
          ...a,
          authenticatorData: reg.authData,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'credential_data_unexpected',
      );
    });

    it('reports the backup state, and rejects a backup-eligible credential that lost BE (webauthn:L3-7.2-s19)', async () => {
      const { auth, stored } = await registered();
      const c = challenge();
      const eligible = { ...stored, backupEligible: true };
      const synced = await auth.assert({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        flags: FLAGS.UP | FLAGS.UV | FLAGS.BE | FLAGS.BS,
        signCount: 0,
      });
      const result = await verifyAssertion({
        ...synced,
        expectedUserHandle: USER,
        credential: eligible,
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
      });
      expect(result.backedUp).toBe(true);
      const lost = await auth.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID });
      await rejects(
        verifyAssertion({
          ...lost,
          expectedUserHandle: USER,
          credential: eligible,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'backup_eligibility_changed',
      );
    });

    it('rejects a signature over other bytes, and a signature from another key (webauthn:L3-7.2-s21)', async () => {
      const { auth, stored } = await registered();
      const c = challenge();
      const a = await auth.assert({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        signOver: new Uint8Array([1, 2, 3]),
      });
      await rejects(
        verifyAssertion({
          ...a,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'signature_invalid',
      );
      const stranger = await createSoftAuthenticator(alg);
      const b = await stranger.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID });
      await rejects(
        verifyAssertion({
          ...b,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'signature_invalid',
      );
    });

    it('rejects authenticator data altered after signing (webauthn:L3-7.2-s21)', async () => {
      const { auth, stored } = await registered();
      const c = challenge();
      const a = await auth.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID, signCount: 3 });
      const altered = Uint8Array.from(a.authenticatorData);
      altered[36] = 9; // the sign count's last byte
      await rejects(
        verifyAssertion({
          ...a,
          authenticatorData: altered,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
        'signature_invalid',
      );
    });

    it.each([
      [0, 0, true],
      [0, 1, true],
      [5, 6, true],
      [5, 5, false],
      [5, 4, false],
      [5, 0, false],
      [0xfffffffe, 0xffffffff, true],
    ])(
      'applies the counter rule: stored %i, received %i, accepted %s (webauthn:L3-7.2-s22)',
      async (stored, received, accepted) => {
        const { auth, stored: record } = await registered();
        const c = challenge();
        const a = await auth.assert({
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
          signCount: received,
        });
        const run = verifyAssertion({
          ...a,
          expectedUserHandle: USER,
          credential: { ...record, signCount: stored },
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        });
        if (accepted) await expect(run).resolves.toEqual({ signCount: received, backedUp: false });
        else await rejects(run, 'counter_rollback');
      },
    );

    it('parses and ignores authenticator extensions (webauthn:L3-7.2-s23)', async () => {
      const { auth, stored } = await registered();
      const c = challenge();
      const a = await auth.assert({
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
        extensions: new Map([['x', true]]),
      });
      await expect(
        verifyAssertion({
          ...a,
          expectedUserHandle: USER,
          credential: stored,
          challenge: c,
          origin: ORIGIN,
          rpId: RP_ID,
        }),
      ).resolves.toBeDefined();
    });
  });
});

describe('cross-algorithm', () => {
  it('rejects an RS256 signature checked with an ES256 key and the reverse', async () => {
    const es = await authenticators[-7];
    const rs = await authenticators[-257];
    const c = challenge();
    const rsAssertion = await rs.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID });
    await expect(
      verifyAssertion({
        ...rsAssertion,
        expectedUserHandle: USER,
        credential: { publicKeyBytes: es.coseKey, signCount: 0, backupEligible: false },
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
      }),
    ).rejects.toBeInstanceOf(WebAuthnError);
    const esAssertion = await es.assert({ challenge: c, origin: ORIGIN, rpId: RP_ID });
    await expect(
      verifyAssertion({
        ...esAssertion,
        expectedUserHandle: USER,
        credential: { publicKeyBytes: rs.coseKey, signCount: 0, backupEligible: false },
        challenge: c,
        origin: ORIGIN,
        rpId: RP_ID,
      }),
    ).rejects.toBeInstanceOf(WebAuthnError);
  });
});
