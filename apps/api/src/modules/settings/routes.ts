// The center's settings (T1.1): admins read and change them. Parents get them with their own screens.
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import { CenterSettingsSchema, UpdateSettingsRequestSchema } from './model.ts';
import { readSettings, updateSettings } from './service.ts';

const access = {
  roles: ['admin'],
  ownership: { none: "the center's own settings, the same for every admin; they name no person" },
} as const;

const settingsResponse = (description: string) =>
  ({
    200: { description, content: { 'application/json': { schema: CenterSettingsSchema } } },
  }) as const;

export const settingsRoute = defineRoute({
  method: 'get',
  path: '/api/admin/settings',
  access,
  summary: "The center's phone and group link",
  responses: settingsResponse('The settings; version 0 when none were saved yet'),
});

export const updateSettingsRoute = defineRoute({
  method: 'put',
  path: '/api/admin/settings',
  access,
  summary: 'Save the settings, from the version last read; every admin is notified',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateSettingsRequestSchema } },
    },
  },
  responses: settingsResponse('The settings as saved'),
});

export function registerSettingsRoutes(app: ApiApp, deps: AppDeps): void {
  app.openapi(settingsRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(await readSettings(deps), 200);
  });

  app.openapi(updateSettingsRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    const update = c.req.valid('json');
    return c.json(await updateSettings(deps, c.var.scope, requirePrincipal(c), update), 200);
  });
}

export const settingsModule: ApiModule = { name: 'settings', register: registerSettingsRoutes };
