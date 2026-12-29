// Recovery and enrolment codes (T0.5b, design §1.4, R1, R5 S3–S4). A code is 128 random bits shown as
// 26 Crockford base32 characters; only its HMAC under MFA_RECOVERY_KEYS is stored, with the key ID, so
// the plaintext never reaches the database. Using a code in a verify step opens an enrolment step: in
// one batch the code is marked used by this request, the new step is inserted with its person taken
// from a subselect that holds only while that mark and the old step exist (NOT NULL abort otherwise),
// the person's factors and sessions end, and MFA enters `recovering`. Remaining recovery codes stay
// valid until the next activation; an enrolment code is used up here.
import { timingSafeEqualText } from '../../../platform/crypto/compare.ts';
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import { normaliseCrockford, toCrockford } from '../../../platform/crypto/encoding.ts';
import { mac } from '../../../platform/crypto/keyring.ts';
import { randomId, randomToken } from '../../../platform/crypto/tokens.ts';
import { endAllSessionsStatement } from '../../accounts/index.ts';
import { auditEntry } from '../../audit/index.ts';
import {
  CODE_BYTES,
  CODE_LENGTH,
  ENROLMENT_CODE_LIFETIME_MS,
  PENDING_LIFETIME_MS,
} from '../model.ts';
import type { CodeRow, StoredCode } from '../repository.ts';
import {
  commitGuarded,
  enforceIpLimit,
  logFailure,
  type MfaRequest,
  wrongFactor,
} from './common.ts';
import type { MfaContext } from './context.ts';
import { chargeAttempt, recordFailurePattern } from './throttle.ts';

export type CodeKind = StoredCode['kind'];

/** What is MACed: the kind, the person and the code, so a code never matches another person's row. */
const codeMessage = (kind: CodeKind, personId: string, code: string): string =>
  `mfa.${kind}.v1|${personId}|${code}`;

/** A code for display: five groups, easier to copy from a printed sheet. */
const formatCode = (code: string): string =>
  [
    code.slice(0, 5),
    code.slice(5, 10),
    code.slice(10, 15),
    code.slice(15, 20),
    code.slice(20),
  ].join('-');

/** New codes: the plaintexts to show once, and the rows (HMAC and key ID) to store. */
export async function newCodes(
  context: MfaContext,
  personId: string,
  kind: CodeKind,
  count: number,
): Promise<{ readonly plain: string[]; readonly rows: CodeRow[] }> {
  const plain: string[] = [];
  const rows: CodeRow[] = [];
  for (let index = 0; index < count; index += 1) {
    const code = toCrockford(crypto.getRandomValues(new Uint8Array(CODE_BYTES)));
    plain.push(formatCode(code));
    rows.push({
      id: randomId(),
      codeHmac: await mac(context.codeKeys, codeMessage(kind, personId, code)),
      keyId: context.codeKeys.current.id,
    });
  }
  return { plain, rows };
}

/** One enrolment code (a peer reset, or a new admin): the text to show once and the row to store. */
export async function newEnrolmentCode(context: MfaContext, personId: string, now: number) {
  const codes = await newCodes(context, personId, 'enrolment', 1);
  const [row] = codes.rows;
  const [plain] = codes.plain;
  if (row === undefined || plain === undefined) throw new Error('No enrolment code was made.');
  return { plain, row, expiresAt: now + ENROLMENT_CODE_LIFETIME_MS };
}

/**
 * The stored code a typed code matches, or null. One HMAC per kind and key ID present, and every row
 * compared in constant time, whether or not an earlier one matched.
 */
async function matchCode(
  context: MfaContext,
  request: MfaRequest,
  code: string,
  rows: readonly StoredCode[],
): Promise<StoredCode | null> {
  const { personId } = request.pending;
  const macs = new Map<string, string | null>();
  let matched: StoredCode | null = null;
  for (const row of rows) {
    const slot = `${row.kind}|${row.keyId}`;
    if (!macs.has(slot)) {
      const known = context.codeKeys.entries.has(row.keyId);
      // The code cannot match, and the person is told it is wrong: the log says why (D-107).
      if (!known) {
        request.scope.logger.error({
          event: 'auth.mfa_key_unknown',
          ring: 'recovery',
          keyId: row.keyId,
        });
      }
      macs.set(
        slot,
        known
          ? await mac(context.codeKeys, codeMessage(row.kind, personId, code), row.keyId)
          : null,
      );
    }
    const expected = macs.get(slot) ?? null;
    if (expected !== null && timingSafeEqualText(expected, row.codeHmac) && matched === null) {
      matched = row;
    }
  }
  return matched;
}

/** A step to install in the browser: the raw token appears here once. */
export interface IssuedStep {
  readonly token: string;
  readonly maxAgeSeconds: number;
}

/** Uses a recovery or enrolment code in a verify step; the answer is a fresh enrolment step. */
export async function useCode(
  context: MfaContext,
  request: MfaRequest,
  rawCode: string,
): Promise<IssuedStep> {
  await enforceIpLimit(context, request);
  const charge = await chargeAttempt(context, request);
  const { personId, pendingKey } = request.pending;
  const code = normaliseCrockford(rawCode, CODE_LENGTH);
  const rows = code === null ? [] : await context.repo.usableCodes(personId, request.now);
  const matched = code === null ? null : await matchCode(context, request, code, rows);
  if (matched === null) {
    logFailure(
      request,
      code === null ? 'malformed' : rows.length === 0 ? 'no_factor' : 'wrong_code',
    );
    await recordFailurePattern(context, request, charge, 'code');
    throw wrongFactor();
  }

  const token = randomToken();
  const lifetime = PENDING_LIFETIME_MS.enroll;
  const idHash = await sha256Hex(token);
  const requestId = request.scope.trace.requestId;
  const remaining = rows.filter((row) => row.kind === 'recovery' && row.id !== matched.id).length;
  await commitGuarded(
    context,
    request,
    [
      context.repo.markCodeUsed(matched.id, personId, requestId, request.now),
      context.repo.openEnrolFromCode(
        {
          idHash,
          personId,
          purpose: 'enroll',
          createdAt: request.now,
          expiresAt: request.now + lifetime,
        },
        pendingKey,
        matched.id,
        requestId,
      ),
      auditEntry(
        request.scope,
        {
          action: 'mfa.recovery_used',
          actorId: personId,
          subjectId: personId,
          occurredAt: request.now,
          details: { kind: matched.kind, remaining },
        },
        { subject: context.repo.personOfPending(idHash) },
      ),
      ...context.repo.enterRecovery(personId, request.now),
      context.repo.resetThrottle(personId, request.now),
      endAllSessionsStatement(context.deps, personId),
      context.repo.endOtherPending(personId, idHash),
    ],
    ['mfa_pending.person_id', 'audit_log.subject_id'],
  );
  request.scope.logger.info({ event: 'auth.mfa_recovery_used', personId, kind: matched.kind });
  return { token, maxAgeSeconds: Math.floor(lifetime / 1000) };
}
