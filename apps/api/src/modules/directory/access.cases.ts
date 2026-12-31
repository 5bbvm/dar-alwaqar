// The access cases of the directory (D-086, T1.3a): admins only; an erased person is a stranger.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

export const directoryAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'GET /api/admin/home',
    cases: [{ kind: 'allowed', role: 'admin', status: 200 }],
  },
  {
    route: 'POST /api/admin/people/search',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: { body: { list: 'parents', search: '', awaitingFirstSignIn: false, offset: 0 } },
        status: 200,
      },
    ],
  },
  {
    route: 'POST /api/admin/people/same-name',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: { body: { fullName: 'Synthetic Person' } },
        status: 200,
      },
    ],
  },
  {
    route: 'GET /api/admin/people/{personId}',
    cases: [
      {
        kind: 'own',
        role: 'admin',
        request: { path: '/api/admin/people/{other}' },
        status: 200,
      },
      { kind: 'foreign', role: 'admin', request: { path: '/api/admin/people/{erased}' } },
    ],
  },
  {
    route: 'GET /api/admin/sections',
    cases: [{ kind: 'allowed', role: 'admin', status: 200 }],
  },
  {
    route: 'GET /api/admin/sections/{sectionId}',
    cases: [
      {
        kind: 'own',
        role: 'admin',
        request: { path: '/api/admin/sections/{section}' },
        status: 200,
      },
      { kind: 'foreign', role: 'admin', request: { path: '/api/admin/sections/{erased}' } },
    ],
  },
];
