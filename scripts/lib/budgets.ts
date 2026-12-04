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
