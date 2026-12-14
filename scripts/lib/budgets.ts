import { gzipSync } from 'node:zlib';

/** The subset of a Vite build manifest entry that the budget check needs. */
export interface ManifestChunk {
  file: string;
  isEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
}

export type Manifest = Record<string, ManifestChunk>;

export interface BudgetResult {
  entry: string;
  files: string[];
  gzipBytes: number;
  maxBytes: number;
  ok: boolean;
}

/**
 * Lists the JavaScript files a browser must load before an entry can run: the entry chunk and
 * every chunk it imports statically, transitively. Dynamic imports load later and are excluded.
 */
export function initialJsFiles(manifest: Manifest, entryKey: string): string[] {
  if (manifest[entryKey] === undefined) {
    throw new Error(`Entry "${entryKey}" is not in the Vite manifest.`);
  }
  const files = new Set<string>();
  const visited = new Set<string>();
  const visit = (key: string): void => {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (chunk === undefined) {
      throw new Error(`Chunk "${key}" is imported but missing from the Vite manifest.`);
    }
    files.add(chunk.file);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  visit(entryKey);
  return [...files].filter((file) => file.endsWith('.js'));
}

/** A role's path: the entry plus the role layout (D-064, T0.7 plan P4.1). */
export interface RoleBudget {
  readonly role: string;
  /** The layout's manifest key, such as `src/roles/parent/layout.tsx`. */
  readonly layout: string;
  readonly maxBytes: number;
}

/**
 * The JavaScript a role's first screen needs: the entry's static closure and the layout's. Lazy
 * parts the layout loads later (its sheets) are not counted, as for the entry.
 */
export function roleFiles(manifest: Manifest, entryKey: string, layoutKey: string): string[] {
  return [
    ...new Set([...initialJsFiles(manifest, entryKey), ...initialJsFiles(manifest, layoutKey)]),
  ];
}

export function evaluateRole(
  manifest: Manifest,
  entryKey: string,
  budget: RoleBudget,
  readFile: (file: string) => Uint8Array,
): BudgetResult {
  const files = roleFiles(manifest, entryKey, budget.layout);
  const gzipBytes = files.reduce((total, file) => total + gzipSize(readFile(file)), 0);
  return {
    entry: `role ${budget.role}`,
    files,
    gzipBytes,
    maxBytes: budget.maxBytes,
    ok: gzipBytes <= budget.maxBytes,
  };
}

/** A path through a lazy chunk (T0.7b: the admin sign-in step): the entry plus that chunk. */
export interface PathBudget {
  readonly name: string;
  /** The lazy chunk's manifest key, such as `src/roles/admin/sign-in/entry.tsx`. */
  readonly chunk: string;
  readonly maxBytes: number;
}

export function evaluatePath(
  manifest: Manifest,
  entryKey: string,
  budget: PathBudget,
  readFile: (file: string) => Uint8Array,
): BudgetResult {
  const files = roleFiles(manifest, entryKey, budget.chunk);
  const gzipBytes = files.reduce((total, file) => total + gzipSize(readFile(file)), 0);
  return {
    entry: `path ${budget.name}`,
    files,
    gzipBytes,
    maxBytes: budget.maxBytes,
    ok: gzipBytes <= budget.maxBytes,
  };
}

/** Every JavaScript chunk that is not part of the entry's first load: each is held to a cap. */
export function lazyJsFiles(manifest: Manifest, entryKey: string): string[] {
  const initial = new Set(initialJsFiles(manifest, entryKey));
  const all = new Set(Object.values(manifest).map((chunk) => chunk.file));
  return [...all].filter((file) => file.endsWith('.js') && !initial.has(file)).sort();
}

/** Each chunk's app source modules, then its npm packages as `npm:<name>` (apps/web/scripts/lib/module-map.ts). */
export type ModuleMap = Record<string, readonly string[]>;

/**
 * The chunks holding any module of a role's folder (the layout's folder, `src/roles/<role>/`),
 * so code moved out of the layout chunk into a shared one is still traced (T0.7 plan S15).
 */
export function roleChunks(modules: ModuleMap, layoutKey: string): string[] {
  const folder = layoutKey.slice(0, layoutKey.lastIndexOf('/') + 1);
  return Object.entries(modules)
    .filter(([, ids]) => ids.some((id) => id.startsWith(folder)))
    .map(([file]) => file)
    .sort();
}

/**
 * The isolation rules (design V8, plan S15): no chunk holding a role's code is part of the entry's
 * first load, of another role's first load, or of the service worker's precache, so admin code
 * reaches a phone only when an admin uses it. `swSource` is the built service worker.
 */
export function isolationProblems(
  manifest: Manifest,
  modules: ModuleMap,
  entryKey: string,
  roles: readonly RoleBudget[],
  swSource: string,
): string[] {
  const problems: string[] = [];
  const entry = initialJsFiles(manifest, entryKey);
  const present = roles.filter((role) => manifest[role.layout] !== undefined);
  const closures = new Map(
    present.map((role) => [role, roleFiles(manifest, entryKey, role.layout)] as const),
  );
  for (const role of roles) {
    if (manifest[role.layout] === undefined) {
      problems.push(`role ${role.role}: ${role.layout} is not in the Vite manifest`);
      continue;
    }
    const owned = roleChunks(modules, role.layout);
    if (!owned.includes(manifest[role.layout]?.file ?? '')) {
      problems.push(`role ${role.role}: its layout chunk is not in the module map`);
    }
    for (const own of owned) {
      if (entry.includes(own)) {
        problems.push(`role ${role.role}: ${own} is in the entry's first load`);
      }
      for (const [other, files] of closures) {
        if (other !== role && files.includes(own)) {
          problems.push(`role ${role.role}: ${own} is in role ${other.role}'s first load`);
        }
      }
      if (swSource.includes(own)) problems.push(`role ${role.role}: ${own} is precached`);
    }
  }
  return problems;
}

/** Size in bytes after gzip at maximum compression, as a CDN would serve it. */
export function gzipSize(content: Uint8Array): number {
  return gzipSync(content, { level: 9 }).byteLength;
}

export function evaluateEntry(
  manifest: Manifest,
  entryKey: string,
  maxBytes: number,
  readFile: (file: string) => Uint8Array,
): BudgetResult {
  const files = initialJsFiles(manifest, entryKey);
  const gzipBytes = files.reduce((total, file) => total + gzipSize(readFile(file)), 0);
  return { entry: entryKey, files, gzipBytes, maxBytes, ok: gzipBytes <= maxBytes };
}

export function formatResult(result: BudgetResult): string {
  const status = result.ok ? 'OK  ' : 'FAIL';
  const kb = (bytes: number): string => `${(bytes / 1000).toFixed(1)} KB`;
  return `${status} ${result.entry}: ${kb(result.gzipBytes)} gzip (budget ${kb(result.maxBytes)}, ${result.files.length} file(s))`;
}

/** Files in a Worker bundle that count toward its size cap: code and wasm, never source maps. */
export function workerBundleFiles(files: readonly string[]): string[] {
  return files.filter((file) => /\.(?:m?js|wasm)$/.test(file)).sort();
}

/** The Worker bundle's gzip size against its cap (D-064); wasm counts. */
export function evaluateWorkerBundle(
  label: string,
  files: readonly string[],
  maxBytes: number,
  readFile: (file: string) => Uint8Array,
): BudgetResult {
  const counted = workerBundleFiles(files);
  if (counted.length === 0) throw new Error(`${label}: the bundle has no code files.`);
  const gzipBytes = counted.reduce((total, file) => total + gzipSize(readFile(file)), 0);
  return { entry: label, files: counted, gzipBytes, maxBytes, ok: gzipBytes <= maxBytes };
}

/** A library that must live in one chunk only (T0.7b: the QR library in the admin sign-in chunk). */
export interface Placement {
  readonly package: string;
  /** The manifest key of the only chunk allowed to hold it. */
  readonly chunk: string;
}

/**
 * Where each placed package landed, from the module map's `npm:<name>` entries: it must be in its
 * chunk and in no other, so a shared vendor chunk never carries it into another first load.
 */
export function placementProblems(
  manifest: Manifest,
  modules: ModuleMap,
  placements: readonly Placement[],
): string[] {
  const problems: string[] = [];
  for (const { package: name, chunk } of placements) {
    const own = manifest[chunk]?.file;
    if (own === undefined) {
      problems.push(`${name}: ${chunk} is not in the Vite manifest`);
      continue;
    }
    const holders = Object.entries(modules)
      .filter(([, ids]) => ids.includes(`npm:${name}`))
      .map(([file]) => file);
    if (!holders.includes(own)) problems.push(`${name}: not in ${own}`);
    for (const file of holders.filter((file) => file !== own)) {
      problems.push(`${name}: also in ${file}`);
    }
  }
  return problems;
}
