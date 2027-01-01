// The access cases of the calendar's routes (D-086, T2.1): admins, and a teacher in their own section (T2.2).
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const onSection = (path: string, body: Readonly<Record<string, unknown>>): RouteAccessCases => {
  const { sectionId, ...rest } = body;
  return {
    route: `POST /api/admin/class-sessions${path}`,
    cases: [
      { kind: 'own', role: 'admin', request: { body }, status: 204 },
      { kind: 'foreign', role: 'admin', request: { body: { ...rest, sectionId: '{erased}' } } },
    ],
  };
};

const SESSION = { sectionId: '{meeting}', heldOn: '{today}', startsMinute: 960 };

export const calendarAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'GET /api/admin/closures',
    cases: [{ kind: 'allowed', role: 'admin', status: 200 }],
  },
  {
    route: 'POST /api/admin/closures',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: {
          body: {
            closureId: '{fresh}',
            startsOn: '{tomorrow}',
            endsOn: '{tomorrow}',
            label: 'Synthetic',
          },
        },
        status: 200,
      },
    ],
  },
  {
    route: 'DELETE /api/admin/closures/{closureId}',
    cases: [
      {
        kind: 'own',
        role: 'admin',
        request: { path: '/api/admin/closures/{closure}' },
        status: 204,
      },
      { kind: 'foreign', role: 'admin', request: { path: '/api/admin/closures/{erased}' } },
    ],
  },
  {
    route: 'GET /api/admin/sections/{sectionId}/class-sessions',
    cases: [
      {
        kind: 'own',
        role: 'admin',
        request: { path: '/api/admin/sections/{section}/class-sessions' },
        status: 200,
      },
      {
        kind: 'foreign',
        role: 'admin',
        request: { path: '/api/admin/sections/{erased}/class-sessions' },
      },
    ],
  },
  onSection('', {
    sessionId: '{fresh}',
    sectionId: '{section}',
    heldOn: '{tomorrow}',
    startsMinute: 600,
    endsMinute: 660,
  }),
  onSection('/cancel', SESSION),
  onSection('/restore', SESSION),
  {
    route: 'POST /api/teacher/class-sessions/cancel',
    cases: [
      {
        kind: 'own',
        role: 'teacher',
        request: { body: { sectionId: '{lesson}', heldOn: '{today}', startsMinute: 0 } },
        status: 204,
      },
      {
        kind: 'foreign',
        role: 'teacher',
        request: { body: { sectionId: '{unowned}', heldOn: '{today}', startsMinute: 0 } },
      },
    ],
  },
];
