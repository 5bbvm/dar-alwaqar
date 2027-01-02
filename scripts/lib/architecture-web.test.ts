import { describe, expect, it } from 'vitest';
import { type ArchitectureInput, checkArchitecture, formatViolation } from './architecture.ts';
import { classifyWeb, webEdgeAllowed, webPackageAllowed } from './architecture-web.ts';

const web = {
  dir: 'apps/web',
  name: '@dar-alwaqar/web',
  dependencies: new Set([
    'react',
    '@base-ui/react',
    'lucide-react',
    '@dar-alwaqar/api-client',
    '@dar-alwaqar/shared',
  ]),
  devDependencies: new Set(['@testing-library/react']),
  exports: new Set<string>(),
  structure: 'web' as const,
};
const shared = {
  dir: 'packages/shared',
  name: '@dar-alwaqar/shared',
  dependencies: new Set<string>(),
  exports: new Set(['.']),
  structure: 'imports' as const,
};
const client = { ...shared, dir: 'packages/api-client', name: '@dar-alwaqar/api-client' };

/** A well-formed web tree (D-100); each test adds or overrides files. */
const BASE: Record<string, string> = {
  'apps/web/src/main.tsx':
    "import { App } from './app/app.tsx';\nimport './ui/tokens.css';\nimport { register } from './platform/pwa/register.ts';",
  'apps/web/src/ui/tokens.css': ':root {}',
  'apps/web/src/app/app.tsx':
    "import { Login } from './../features/auth/login.tsx';\nconst a = () => import('../roles/admin/layout.tsx');\nimport { Button } from '../ui/button.tsx';",
  'apps/web/src/features/auth/login.tsx':
    "import { Button } from '../../ui/button.tsx';\nimport { api } from '../../platform/api/client.ts';\nimport { Bar } from '../shell/bar.tsx';\nimport type { ProblemCode } from '@dar-alwaqar/shared';",
  'apps/web/src/features/billing/y.tsx': '',
  'apps/web/src/ui/button.test.tsx': '',
  'apps/web/src/features/shell/bar.tsx':
    "import { t } from '../../platform/i18n/strings.ts';\nimport { Empty } from '../../ui/empty.tsx';",
  'apps/web/src/roles/admin/layout.tsx':
    "import { Bar } from '../../features/shell/bar.tsx';\nimport { Home } from './home.tsx';",
  'apps/web/src/roles/admin/home.tsx': "import { Empty } from '../../ui/empty.tsx';",
  'apps/web/src/ui/button.tsx':
    "import { Button as B } from '@base-ui/react/button';\nimport { ChevronLeft } from 'lucide-react';\nimport { t } from '../platform/i18n/strings.ts';",
  'apps/web/src/ui/empty.tsx': "import { b } from './button.tsx';",
  'apps/web/src/platform/api/client.ts':
    "import { createClient } from '@dar-alwaqar/api-client';\nimport { t } from '../i18n/strings.ts';",
  'apps/web/src/platform/i18n/strings.ts':
    "import type { ProblemCode } from '@dar-alwaqar/shared';",
  'apps/web/src/platform/pwa/register.ts': "import { SW_URL } from './constants.ts';",
  'apps/web/src/platform/pwa/constants.ts': '',
  'apps/web/src/sw/sw.ts': "import { route } from './routing.ts';",
  'apps/web/src/sw/routing.ts': "import { SW_URL } from '../platform/pwa/constants.ts';",
  'apps/web/src/testing/render.tsx': "import { App } from '../app/app.tsx';",
  'apps/web/src/features/auth/login.test.tsx':
    "import { Login } from './login.tsx';\nimport { r } from '../../testing/render.tsx';\nimport { L } from '../../roles/admin/layout.tsx';",
};

function check(overrides: Record<string, string | undefined> = {}): string[] {
  const files = new Map<string, string>();
  for (const [path, source] of Object.entries({ ...BASE, ...overrides })) {
    if (source !== undefined) files.set(path, source);
  }
  const input: ArchitectureInput = {
    projects: [web, shared, client],
    files,
    rootDevDependencies: new Set(['vitest']),
  };
  return checkArchitecture(input).map(formatViolation);
}

describe('apps/web structure (D-100)', () => {
  it('accepts the base tree', () => {
    expect(check()).toEqual([]);
  });

  it.each([
    'apps/web/src/utils.ts',
    'apps/web/src/main.ts',
    'apps/web/src/platform/loose.ts',
    'apps/web/src/features/loose.tsx',
    'apps/web/src/roles/guest/layout.tsx',
    'apps/web/src/components/x.tsx',
  ])('rejects the placement of %s', (path) => {
    expect(check({ [path]: '' })).toEqual([
      `${path}: file outside a known place (ARCHITECTURE §Code structure, D-100) (D-062)`,
    ]);
  });

  it.each(['apps/web/src/ui/fonts/waqar-arabic-400.woff2', 'apps/web/src/ui/fonts/OFL.txt'])(
    'accepts the font file %s',
    (path) => {
      expect(check({ [path]: '' })).toEqual([]);
    },
  );

  it.each([
    'apps/web/src/app/theme.css',
    'apps/web/src/ui/logo.svg',
    'apps/web/src/ui/x/y.css',
    'apps/web/src/ui/fonts/x.ttf',
    'apps/web/src/ui/fonts/LICENSE.txt',
    'apps/web/src/ui/font.woff2',
  ])('rejects the asset %s outside ui/*.css and the font', (path) => {
    expect(check({ [path]: '' })).toEqual([
      `${path}: only ui/*.css and the font in ui/fonts/ may sit under apps/web/src (D-100) (D-062)`,
    ]);
  });

  it.each([
    [
      'apps/web/src/features/auth/x.tsx',
      "import '../billing/y.tsx';",
      'features/auth → features/billing',
    ],
    [
      'apps/web/src/roles/parent/layout.tsx',
      "import '../admin/home.tsx';",
      'roles/parent → roles/admin',
    ],
    ['apps/web/src/ui/x.tsx', "import '../features/shell/bar.tsx';", 'ui → features/shell'],
    ['apps/web/src/ui/x.tsx', "import '../platform/api/client.ts';", 'ui → platform/api'],
    ['apps/web/src/platform/api/x.ts', "import '../../ui/button.tsx';", 'platform/api → ui'],
    ['apps/web/src/sw/x.ts', "import '../platform/pwa/register.ts';", 'sw → platform/pwa'],
    ['apps/web/src/app/x.tsx', "import '../roles/admin/layout.tsx';", 'app → roles/admin'],
    [
      'apps/web/src/app/x.tsx',
      "const a = () => import('../roles/admin/home.tsx');",
      'app → roles/admin',
    ],
    ['apps/web/src/features/auth/x.tsx', "import '../../app/app.tsx';", 'features/auth → app'],
    ['apps/web/src/app/x.tsx', "import '../testing/render.tsx';", 'app → testing'],
    ['apps/web/src/app/x.tsx', "import '../main.tsx';", 'app → entry'],
  ])('rejects %s importing %s', (file, source, edge) => {
    const specifier = /'([^']+)'/.exec(source)?.[1] ?? '';
    expect(check({ [file]: source })).toEqual([
      `${file} → ${specifier}: import not allowed: ${edge} (D-062)`,
    ]);
  });

  it.each([
    ['apps/web/src/features/auth/x.tsx', '@dar-alwaqar/api-client', 'features/auth'],
    ['apps/web/src/features/auth/x.tsx', '@base-ui/react/dialog', 'features/auth'],
    ['apps/web/src/roles/admin/x.tsx', 'lucide-react', 'roles/admin'],
    ['apps/web/src/sw/x.ts', 'react', 'sw'],
  ])('keeps package %2$s out of %1$s', (file, specifier, from) => {
    const name = specifier.startsWith('@base-ui') ? '@base-ui/react' : specifier;
    expect(check({ [file]: `import x from '${specifier}';` })).toEqual([
      `${file} → ${specifier}: ${from} may not import ${name} (D-100) (D-062)`,
    ]);
  });

  it('never lets a test file be imported', () => {
    expect(check({ 'apps/web/src/ui/x.tsx': "import './button.test.tsx';" })).toContain(
      'apps/web/src/ui/x.tsx → ./button.test.tsx: test files are never imported (D-062)',
    );
  });

  it('classifies the roles by name only', () => {
    expect(classifyWeb('roles/teacher/layout.tsx')).toEqual({ kind: 'role', role: 'teacher' });
    expect(classifyWeb('roles/teacher.tsx')).toBeUndefined();
    expect(classifyWeb('platform/Api/x.ts')).toBeUndefined();
  });

  it('lets the app reach a role only through its literal lazy layout', () => {
    const app = { kind: 'app' } as const;
    const admin = { kind: 'role', role: 'admin' } as const;
    expect(webEdgeAllowed(app, admin, 'roles/admin/layout.tsx', true)).toBe(true);
    expect(webEdgeAllowed(app, admin, 'roles/admin/layout.tsx', false)).toBe(false);
    expect(webEdgeAllowed(app, admin, 'roles/admin/home.tsx', true)).toBe(false);
  });

  it('shares the attendance with teachers and admins only', () => {
    const attendance = { kind: 'feature', feature: 'attendance' } as const;
    const page = 'features/attendance/load.ts';
    for (const role of ['teacher', 'admin', 'parent', 'student'] as const) {
      const taking = role === 'teacher' || role === 'admin';
      expect(webEdgeAllowed({ kind: 'role', role }, attendance, page, false)).toBe(taking);
    }
  });

  it('allows free packages elsewhere and none in the service worker', () => {
    expect(webPackageAllowed({ kind: 'feature', feature: 'auth' }, 'react')).toBe(true);
    expect(webPackageAllowed({ kind: 'platform', area: 'api' }, '@dar-alwaqar/api-client')).toBe(
      true,
    );
    expect(webPackageAllowed({ kind: 'sw' }, '@dar-alwaqar/shared')).toBe(false);
  });
});

describe('apps/web testing helpers', () => {
  it('may use the root test tooling, like tests', () => {
    expect(
      check({ 'apps/web/src/testing/setup.ts': "import { afterEach } from 'vitest';" }),
    ).toEqual([]);
    expect(check({ 'apps/web/src/ui/x.tsx': "import { it } from 'vitest';" })).toEqual([
      'apps/web/src/ui/x.tsx → vitest: package vitest is not declared in apps/web/package.json (D-062)',
    ]);
  });
});

describe('apps/web new URL(…, import.meta.url)', () => {
  it('is checked like an import in runtime code, and ignored in tests', () => {
    const files = {
      'apps/web/src/features/a/x.tsx':
        "const u = new URL('../../roles/admin/layout.tsx', import.meta.url);",
      'apps/web/src/features/a/x.test.tsx':
        "const u = new URL('../../roles/admin/layout.tsx', import.meta.url);",
      'apps/web/src/roles/admin/layout.tsx': '',
    };
    expect(check(files)).toEqual([
      'apps/web/src/features/a/x.tsx → ../../roles/admin/layout.tsx: import not allowed: features/a → roles/admin (D-062)',
    ]);
  });
});

describe('apps/web review rules (T0.7 P1)', () => {
  it('places web tests like their code', () => {
    expect(check({ 'apps/web/src/anything/x.test.tsx': '' })).toEqual([
      'apps/web/src/anything/x.test.tsx: file outside a known place (ARCHITECTURE §Code structure, D-100) (D-062)',
    ]);
  });

  it('keeps the service worker shared file a leaf', () => {
    expect(
      check({
        'apps/web/src/platform/pwa/constants.ts': "import { a } from '../i18n/format.ts';",
        'apps/web/src/platform/i18n/format.ts': '',
      }),
    ).toEqual([
      "apps/web/src/platform/pwa/constants.ts → ../i18n/format.ts: the service worker's shared file imports nothing (D-062)",
    ]);
  });
});

describe('apps/web devDependencies', () => {
  it('are for tests and testing helpers only', () => {
    expect(
      check({
        'apps/web/src/ui/x.tsx': "import { render } from '@testing-library/react';",
        'apps/web/src/ui/x.test.tsx': "import { render } from '@testing-library/react';",
        'apps/web/src/testing/setup.ts': "import { cleanup } from '@testing-library/react';",
      }),
    ).toEqual([
      'apps/web/src/ui/x.tsx → @testing-library/react: package @testing-library/react is not declared in apps/web/package.json (D-062)',
    ]);
  });
});

describe('apps/web import.meta.url', () => {
  it('is refused outside the literal new URL form', () => {
    expect(
      check({ 'apps/web/src/ui/x.tsx': 'const u = new URL(`./a.svg`, import.meta.url);' }),
    ).toEqual([
      "apps/web/src/ui/x.tsx → import.meta.url: only new URL('<path>', import.meta.url) is allowed (D-062)",
    ]);
  });
});

describe('apps/web role-only code (T0.7b, D-103)', () => {
  it('lets the app load the admin sign-in step through its literal lazy entry only', () => {
    const app = { kind: 'app' } as const;
    const admin = { kind: 'role', role: 'admin' } as const;
    expect(webEdgeAllowed(app, admin, 'roles/admin/sign-in/entry.tsx', true)).toBe(true);
    expect(webEdgeAllowed(app, admin, 'roles/admin/sign-in/entry.tsx', false)).toBe(false);
    expect(webEdgeAllowed(app, admin, 'roles/admin/sign-in/step.tsx', true)).toBe(false);
    const feature = { kind: 'feature', feature: 'auth' } as const;
    expect(webEdgeAllowed(feature, admin, 'roles/admin/sign-in/entry.tsx', true)).toBe(false);
    const parent = { kind: 'role', role: 'parent' } as const;
    expect(webEdgeAllowed(parent, admin, 'roles/admin/sign-in/entry.tsx', true)).toBe(false);
  });

  it('lets a role reuse the auth helpers and the shell, and no other feature', () => {
    const admin = { kind: 'role', role: 'admin' } as const;
    expect(webEdgeAllowed(admin, { kind: 'feature', feature: 'auth' }, '', false)).toBe(true);
    expect(webEdgeAllowed(admin, { kind: 'feature', feature: 'shell' }, '', false)).toBe(true);
    expect(webEdgeAllowed(admin, { kind: 'feature', feature: 'billing' }, '', false)).toBe(false);
  });

  it('accepts code a role reaches in its own folder, through the layout or the sign-in entry', () => {
    expect(
      check({
        'apps/web/src/app/app.tsx':
          "const a = () => import('../roles/admin/layout.tsx');\nconst s = () => import('../roles/admin/sign-in/entry.tsx');\nimport { Login } from './../features/auth/login.tsx';\nimport { Button } from '../ui/button.tsx';",
        'apps/web/src/roles/admin/sign-in/entry.tsx':
          "import { qr } from './qr.tsx';\nimport { f } from '../../../features/auth/login.tsx';",
        'apps/web/src/roles/admin/sign-in/qr.tsx': '',
      }),
    ).toEqual([]);
  });

  it('refuses a file outside the folder that only one role reaches, statically', () => {
    expect(
      check({
        'apps/web/src/roles/admin/home.tsx':
          "import { Empty } from '../../ui/empty.tsx';\nimport { c } from '../../platform/webauthn/codec.ts';",
        'apps/web/src/platform/webauthn/codec.ts': "import { b } from './bytes.ts';",
        'apps/web/src/platform/webauthn/bytes.ts': '',
      }),
    ).toEqual([
      'apps/web/src/platform/webauthn/bytes.ts: only roles/admin/ reaches this file: move it under roles/admin/ (D-103) (D-062)',
      'apps/web/src/platform/webauthn/codec.ts: only roles/admin/ reaches this file: move it under roles/admin/ (D-103) (D-062)',
    ]);
  });

  it('refuses one reached only through a role’s dynamic import, and through a type import', () => {
    expect(
      check({
        'apps/web/src/roles/parent/layout.tsx':
          "const x = () => import('../../platform/report/view.tsx');\nimport type { T } from '../../platform/report/types.ts';",
        'apps/web/src/app/app.tsx':
          "import { Login } from './../features/auth/login.tsx';\nconst a = () => import('../roles/admin/layout.tsx');\nconst p = () => import('../roles/parent/layout.tsx');\nimport { Button } from '../ui/button.tsx';",
        'apps/web/src/platform/report/view.tsx': '',
        'apps/web/src/platform/report/types.ts': '',
      }),
    ).toEqual([
      'apps/web/src/platform/report/types.ts: only roles/parent/ reaches this file: move it under roles/parent/ (D-103) (D-062)',
      'apps/web/src/platform/report/view.tsx: only roles/parent/ reaches this file: move it under roles/parent/ (D-103) (D-062)',
    ]);
  });

  it('accepts a file two roles share, and ignores tests and testing helpers', () => {
    expect(
      check({
        'apps/web/src/roles/parent/layout.tsx':
          "import { v } from '../../platform/report/view.tsx';",
        'apps/web/src/roles/admin/home.tsx':
          "import { Empty } from '../../ui/empty.tsx';\nimport { v } from '../../platform/report/view.tsx';",
        'apps/web/src/app/app.tsx':
          "import { Login } from './../features/auth/login.tsx';\nconst a = () => import('../roles/admin/layout.tsx');\nconst p = () => import('../roles/parent/layout.tsx');\nimport { Button } from '../ui/button.tsx';",
        'apps/web/src/platform/report/view.tsx': '',
        'apps/web/src/platform/report/view.test.tsx':
          "import { h } from '../../roles/admin/home.tsx';",
      }),
    ).toEqual([]);
  });
});
