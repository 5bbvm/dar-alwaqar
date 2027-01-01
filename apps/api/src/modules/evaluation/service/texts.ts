// The texts about a student (T2.4, D-136, D-137), sealed with the notes' keys. The additional data binds each one to
// its row, so a text moved to another student, session or assignment does not open.
import type { AppConfig } from '../../../platform/config/schema.ts';
import {
  type Keyring,
  open,
  parseKeyring,
  type Sealed,
  seal,
} from '../../../platform/crypto/keyring.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';

export type Deps = Pick<AppDeps, 'db' | 'config'>;

const rings = new WeakMap<AppConfig, Keyring>();
/** Parsed once per isolate: the Worker checked it when it started. */
export function notesRing({ config }: Pick<AppDeps, 'config'>): Keyring {
  let ring = rings.get(config);
  if (ring === undefined) {
    ring = parseKeyring(config.notesKeys, 'aes-gcm');
    rings.set(config, ring);
  }
  return ring;
}

export const notePlace = (sessionId: string, studentId: string): string =>
  `evaluations:${sessionId}:${studentId}`;
export const assignmentPlace = (studentId: string, id: string): string =>
  `assignments:${studentId}:${id}`;

export const sealText = (ring: Keyring, text: string, place: string): Promise<Sealed> =>
  seal(ring, new TextEncoder().encode(text), place);

/** The text, or null when it cannot be read, which is logged: the history around it still opens. */
export async function openText(
  { logger }: Pick<RequestScope, 'logger'>,
  ring: Keyring,
  sealed: Sealed,
  place: string,
): Promise<string | null> {
  try {
    return new TextDecoder().decode(await open(ring, sealed, place));
  } catch {
    logger.error({
      event: 'notes.unreadable',
      reason: ring.entries.has(sealed.keyId) ? 'altered' : 'key_unknown',
      keyId: sealed.keyId,
    });
    return null;
  }
}
