// Reading and saving the center's settings (T1.1). A change and its audit entry are one batch, and
// the entry is a notice to every admin: a swapped link would send parents to a stranger's group.
import type { Principal } from '../../platform/http/principal.ts';
import { AppError } from '../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../platform/http/types.ts';
import { liveAdmin } from '../accounts/index.ts';
import { auditEntry, SETTINGS_SUBJECT_ID } from '../audit/index.ts';
import type { CenterSettings, SettingsUpdate } from './model.ts';
import { createSettingsRepository } from './repository.ts';

export const readSettings = (deps: Pick<AppDeps, 'db'>): Promise<CenterSettings> =>
  createSettingsRepository(deps.db).read();

/**
 * Saves the settings if nobody saved them since the version the admin saw, and the caller's own
 * session still stands: both are read inside the batch, so a race cannot slip between them. Saving
 * what is already stored writes nothing and notifies nobody.
 */
export async function updateSettings(
  deps: Pick<AppDeps, 'db'>,
  scope: Pick<RequestScope, 'trace'>,
  caller: Principal,
  update: SettingsUpdate,
  now: number = Date.now(),
): Promise<CenterSettings> {
  const settings = createSettingsRepository(deps.db);
  const stored = await settings.read();
  if (stored.version !== update.version) throw new AppError(409, 'stale_version');
  const fields = (['contactPhone', 'groupLink'] as const).filter(
    (field) => stored[field] !== update[field],
  );
  if (fields.length === 0) return stored;
  const saved = await settings.commit([
    auditEntry(
      scope,
      {
        action: 'settings.updated',
        actorId: caller.personId,
        subjectId: SETTINGS_SUBJECT_ID,
        occurredAt: now,
        details: { fields },
      },
      {
        subject: settings.subjectAtVersion(
          SETTINGS_SUBJECT_ID,
          update.version,
          liveAdmin(deps, caller),
        ),
      },
    ),
    settings.save(update, now),
  ]);
  if (!saved) {
    const current = await settings.read();
    // Someone else saved first; or the caller's session or role ended meanwhile.
    if (current.version !== update.version) throw new AppError(409, 'stale_version');
    throw new AppError(401, 'unauthenticated');
  }
  return { ...update, version: update.version + 1 };
}
