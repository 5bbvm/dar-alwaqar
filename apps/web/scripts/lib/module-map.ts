// The module-to-chunk map (T0.7 plan S15): which source modules each built chunk holds, so the
// budget check can prove that no role's code is bundled into another role's first load. Written to
// dist/.vite/modules.json, which .assetsignore keeps out of the deployment.

export const MODULE_MAP_FILE = '.vite/modules.json';

export interface BuiltChunk {
  readonly fileName: string;
  /** Absolute module ids, as Rollup reports them; virtual ids start with a NUL byte. */
  readonly moduleIds: readonly string[];
}

/** Maps each chunk file to its app source modules, as `src/...` paths with forward slashes. */
export function moduleMap(chunks: readonly BuiltChunk[], root: string): Record<string, string[]> {
  const prefix = `${root.replaceAll('\\', '/').replace(/\/$/, '')}/`;
  const map: Record<string, string[]> = {};
  for (const chunk of chunks) {
    map[chunk.fileName] = chunk.moduleIds
      .map((id) => id.replaceAll('\\', '/').split('?')[0] ?? '')
      .filter((id) => id.startsWith(`${prefix}src/`))
      .map((id) => id.slice(prefix.length))
      .sort();
  }
  return map;
}
