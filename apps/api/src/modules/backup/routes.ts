// The admins' backup endpoints (T0.8c, D-108; T2.0, D-130): what the newest backup is, and its download. The file is
// ciphertext, and the private key is on neither Cloudflare nor GitHub (D-041).
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import { BackupDownloadRequestSchema, LatestBackupSchema } from './model/api.ts';
import { startDownload } from './service/download.ts';
import { findLatest, isStale } from './service/latest.ts';

/** Five minutes, as for a password change (D-040); restated, because a model imports no other module. */
const DOWNLOAD_REAUTH_MS = 5 * 60_000;

const WHOLE_CENTER =
  "the backup is the center's, the same for every admin; the request names no person";

export const latestBackupRoute = defineRoute({
  method: 'get',
  path: '/api/admin/backups/latest',
  access: { roles: ['admin'], ownership: { none: WHOLE_CENTER } },
  summary: 'The newest nightly backup, or null when there is none',
  responses: {
    200: {
      description: 'The newest backup',
      content: { 'application/json': { schema: LatestBackupSchema } },
    },
  },
});

export const downloadBackupRoute = defineRoute({
  method: 'post',
  path: '/api/admin/backups/download',
  access: {
    roles: ['admin'],
    ownership: { none: WHOLE_CENTER },
    reauthWithinMs: DOWNLOAD_REAUTH_MS,
  },
  summary: 'Download one encrypted backup; every admin is notified',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: BackupDownloadRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'The age-encrypted backup: one file, or an archive of its parts',
      content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
    },
  },
});

export function registerBackupRoutes(app: ApiApp, deps: AppDeps): void {
  app.openapi(latestBackupRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    const latest = await findLatest(deps.backups);
    return c.json({ latest, stale: isStale(latest, Date.now()) }, 200);
  });

  app.openapi(downloadBackupRoute, async (c) => {
    const { key } = c.req.valid('json');
    const { fileName, size, body } = await startDownload(
      deps,
      c.var.scope,
      requirePrincipal(c),
      key,
    );
    return c.body(body, 200, {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(size),
      // The name is the key's own: digits, letters and hyphens only.
      'Content-Disposition': `attachment; filename="${fileName}"`,
    });
  });
}

export const backupModule: ApiModule = { name: 'backup', register: registerBackupRoutes };
