// The `apps/web` structure (D-100, ARCHITECTURE §Code structure), enforced like the API's (D-062).
// Pure: `architecture.ts` calls these for every file under `apps/web/src`. Allowlist: any edge not
// listed here is denied.

export const ROLES = ['admin', 'teacher', 'parent', 'student'] as const;
type Role = (typeof ROLES)[number];

/** Where a file under `apps/web/src` sits. */
export type WebPlace =
  | { readonly kind: 'entry' }
  | { readonly kind: 'app' }
  | { readonly kind: 'platform'; readonly area: string }
  | { readonly kind: 'ui' }
  | { readonly kind: 'feature'; readonly feature: string }
  | { readonly kind: 'role'; readonly role: Role }
  | { readonly kind: 'sw' }
  | { readonly kind: 'testing' };

const NAME = /^[a-z][a-z0-9-]*$/;
/** The one platform file the service worker may share with the page (lib-neutral constants). */
export const SW_SHARED_FILE = 'platform/pwa/constants.ts';

/** Classifies a path relative to `apps/web/src`; undefined means "not a known place". */
export function classifyWeb(relative: string): WebPlace | undefined {
  if (relative === 'main.tsx') return { kind: 'entry' };
  const parts = relative.split('/');
  const [top, second] = parts;
  if (parts.length < 2 || top === undefined) return undefined;
  switch (top) {
    case 'app':
      return { kind: 'app' };
    case 'ui':
      return { kind: 'ui' };
    case 'sw':
      return { kind: 'sw' };
    case 'testing':
      return { kind: 'testing' };
    case 'platform':
      return parts.length >= 3 && second !== undefined && NAME.test(second)
        ? { kind: 'platform', area: second }
        : undefined;
    case 'features':
      return parts.length >= 3 && second !== undefined && NAME.test(second)
        ? { kind: 'feature', feature: second }
        : undefined;
    case 'roles': {
      const role = ROLES.find((candidate) => candidate === second);
      return parts.length >= 3 && role !== undefined ? { kind: 'role', role } : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Non-code files allowed under `apps/web/src` (D-100 amends D-062): stylesheets in `ui/`, and the
 * app font with its licence in `ui/fonts/` (D-101 item 2).
 */
export function webAssetAllowed(relative: string): boolean {
  return (
    /^ui\/[a-z0-9-]+\.css$/.test(relative) ||
    /^ui\/fonts\/[a-z0-9-]+\.woff2$/.test(relative) ||
    relative === 'ui/fonts/OFL.txt'
  );
}

/** The literal path of a role's lazily loaded layout, a way into a role folder. */
export const roleLayout = (role: Role): string => `roles/${role}/layout.tsx`;

/**
 * The other literal lazy entries into a role folder that `app/` may load (T0.7b, D-103): the admin
 * sign-in step, which runs before there is a session, so it is not reached through the layout.
 */
export const ROLE_ENTRIES: readonly string[] = ['roles/admin/sign-in/entry.tsx'];

const roleFolder = (role: Role): string => `roles/${role}/`;

/**
 * Code only one role reaches lives in that role's folder (T0.7b, D-103), so the budgets' isolation
 * check, which owns chunks by folder, sees all of it. `graph` maps each runtime file under `src`
 * (tests and `testing/` left out) to the files it imports, static or literal dynamic, type-only
 * imports included (the scanner does not tell them apart, so the rule errs strict). A file reached
 * from `main.tsx`, but no longer reached once one role's folder is cut out of the graph, is reached
 * only through that role: it must sit in that folder. Returns `[file, role]` pairs.
 */
export function roleOnlyFiles(
  graph: ReadonlyMap<string, readonly string[]>,
  entry = 'main.tsx',
): [string, Role][] {
  const reach = (skip: string | undefined): Set<string> => {
    const seen = new Set<string>();
    const stack = [entry];
    while (stack.length > 0) {
      const file = stack.pop() as string;
      if (seen.has(file)) continue;
      seen.add(file);
      // A file in the cut folder is reached, but nothing is reached through it.
      if (skip !== undefined && file.startsWith(skip)) continue;
      for (const target of graph.get(file) ?? []) stack.push(target);
    }
    return seen;
  };
  const all = reach(undefined);
  const found: [string, Role][] = [];
  for (const role of ROLES) {
    const folder = roleFolder(role);
    const without = reach(folder);
    for (const file of [...all].sort()) {
      if (!file.startsWith(folder) && !without.has(file)) found.push([file, role]);
    }
  }
  return found;
}

/**
 * Whether a non-test web file may import another. `targetRelative` is the target's path under
 * `src`; `dynamic` marks a literal `import()`.
 */
export function webEdgeAllowed(
  from: WebPlace,
  to: WebPlace,
  targetRelative: string,
  dynamic: boolean,
): boolean {
  if (to.kind === 'testing') return from.kind === 'testing';
  if (to.kind === 'entry') return false;
  switch (from.kind) {
    case 'entry':
      return to.kind === 'app' || to.kind === 'ui' || (to.kind === 'platform' && to.area === 'pwa');
    case 'app':
      if (to.kind === 'role') {
        return (
          dynamic &&
          (targetRelative === roleLayout(to.role) || ROLE_ENTRIES.includes(targetRelative))
        );
      }
      return to.kind !== 'sw';
    case 'feature':
      return (
        to.kind === 'ui' ||
        to.kind === 'platform' ||
        (to.kind === 'feature' && (to.feature === from.feature || to.feature === 'shell'))
      );
    case 'role':
      return (
        to.kind === 'ui' ||
        to.kind === 'platform' ||
        // The shell, and the auth helpers the admin sign-in step reuses (T0.7b, D-103).
        (to.kind === 'feature' && (to.feature === 'shell' || to.feature === 'auth')) ||
        // One page for the two roles that take attendance (T2.3, D-135).
        (to.kind === 'feature' &&
          to.feature === 'attendance' &&
          (from.role === 'teacher' || from.role === 'admin')) ||
        (to.kind === 'role' && to.role === from.role)
      );
    case 'ui':
      return to.kind === 'ui' || (to.kind === 'platform' && to.area === 'i18n');
    case 'platform':
      return to.kind === 'platform';
    case 'sw':
      return to.kind === 'sw' || targetRelative === SW_SHARED_FILE;
    case 'testing':
      return true;
  }
}

/** Packages that only one place may import; any other declared package is free (D-100). */
export function webPackageAllowed(from: WebPlace, name: string): boolean {
  if (from.kind === 'sw') return false; // the service worker is self-contained
  if (name === '@dar-alwaqar/api-client') return from.kind === 'platform' && from.area === 'api';
  if (name === '@base-ui/react' || name === 'lucide-react') return from.kind === 'ui';
  return true;
}

export function describeWeb(place: WebPlace): string {
  switch (place.kind) {
    case 'platform':
      return `platform/${place.area}`;
    case 'feature':
      return `features/${place.feature}`;
    case 'role':
      return `roles/${place.role}`;
    default:
      return place.kind;
  }
}
