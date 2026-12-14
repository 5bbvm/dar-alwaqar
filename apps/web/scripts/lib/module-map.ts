// The module-to-chunk map (T0.7 plan S15): which source modules each built chunk holds, so the
// budget check can prove that no role's code is bundled into another role's first load. Written to
// dist/.vite/modules.json, which .assetsignore keeps out of the deployment.

export const MODULE_MAP_FILE = '.vite/modules.json';

export interface BuiltChunk {
  readonly fileName: string;
  /** Absolute module ids, as Rollup reports them; virtual ids start with a NUL byte. */
  readonly moduleIds: readonly string[];
}

/** The package a `node_modules` id belongs to (`name` or `@scope/name`), from its last segment. */
function packageOf(id: string): string | null {
  const at = id.lastIndexOf('/node_modules/');
  if (at < 0) return null;
  const [first = '', second = ''] = id.slice(at + '/node_modules/'.length).split('/');
  return first.startsWith('@') ? `${first}/${second}` : first;
}

/**
 * Maps each chunk file to its app source modules, as `src/...` paths with forward slashes, then the
 * packages it bundles as `npm:<name>`, so the budget check can prove where a library lands (T0.7b:
 * the QR library only in the admin sign-in chunk).
 */
export function moduleMap(chunks: readonly BuiltChunk[], root: string): Record<string, string[]> {
  const prefix = `${root.replaceAll('\\', '/').replace(/\/$/, '')}/`;
  const map: Record<string, string[]> = {};
  for (const chunk of chunks) {
    const ids = chunk.moduleIds.map((id) => id.replaceAll('\\', '/').split('?')[0] ?? '');
    const sources = ids
      .filter((id) => id.startsWith(`${prefix}src/`))
      .map((id) => id.slice(prefix.length))
      .sort();
    const packages = [
      ...new Set(
        ids.flatMap((id) => {
          const name = id.startsWith('\0') ? null : packageOf(id);
          return name === null ? [] : [`npm:${name}`];
        }),
      ),
    ].sort();
    map[chunk.fileName] = [...sources, ...packages];
  }
  return map;
}
