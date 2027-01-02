// The phones' routes (T3.2, D-143): any role, always the caller's own phone. No answer contains an address.
import { ROLES } from '@dar-alwaqar/shared';
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import type { ApiModule } from '../../platform/http/types.ts';
import { ForgetPhoneRequestSchema, PushKeySchema, PushSubscriptionRequestSchema } from './model.ts';
import { forgetPhone, registerPhone } from './service/phones.ts';

export const pushKeyRoute = defineRoute({
  method: 'get',
  path: '/api/push/key',
  access: {
    roles: [...ROLES],
    ownership: { none: "the service's public key, the same for everyone" },
  },
  summary: 'The key a browser ties its push address to',
  responses: {
    200: {
      description: 'The public key',
      content: { 'application/json': { schema: PushKeySchema } },
    },
  },
});

export const registerPhoneRoute = defineRoute({
  method: 'post',
  path: '/api/push/subscriptions',
  access: {
    roles: [...ROLES],
    ownership: { none: 'registers a phone for the caller, taken from the session' },
  },
  summary: 'Send the pushes of the caller to this phone too',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: PushSubscriptionRequestSchema } },
    },
  },
  responses: { 204: { description: 'Registered' } },
});

export const forgetPhoneRoute = defineRoute({
  method: 'delete',
  path: '/api/push/subscriptions',
  access: {
    roles: [...ROLES],
    ownership: { none: "removes only the caller's own phone; any other address is ignored" },
  },
  summary: 'Send this phone nothing more',
  request: {
    body: { required: true, content: { 'application/json': { schema: ForgetPhoneRequestSchema } } },
  },
  responses: { 204: { description: 'Nothing goes to this phone for the caller' } },
});

export const pushModule: ApiModule = {
  name: 'push',
  register(app, deps) {
    app.openapi(pushKeyRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const { publicKey } = await deps.push.identity();
      return c.json({ publicKey }, 200);
    });
    app.openapi(registerPhoneRoute, async (c) => {
      await registerPhone(deps, requirePrincipal(c), c.req.valid('json'));
      return c.body(null, 204);
    });
    app.openapi(forgetPhoneRoute, async (c) => {
      await forgetPhone(deps, requirePrincipal(c), c.req.valid('json').endpoint);
      return c.body(null, 204);
    });
  },
};
