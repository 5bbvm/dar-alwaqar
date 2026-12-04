// Liveness only: no version, environment or dependency details (reconnaissance for an attacker).
import { defineRoute } from '../../platform/http/define-route.ts';
import type { ApiApp, ApiModule } from '../../platform/http/types.ts';
import { HealthSchema } from './model.ts';

export const healthRoute = defineRoute({
  method: 'get',
  path: '/api/health',
  access: 'public',
  summary: 'Liveness check',
  responses: {
    200: {
      description: 'The API is running',
      content: { 'application/json': { schema: HealthSchema } },
    },
  },
});

export function registerHealthRoutes(app: ApiApp): void {
  app.openapi(healthRoute, (c) => c.json({ status: 'ok' as const }, 200));
}

export const healthModule: ApiModule = { name: 'health', register: registerHealthRoutes };
