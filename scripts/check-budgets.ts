// Fails when a bundle exceeds its gzip budget (ARCHITECTURE §Performance budgets, D-064): each web
// entry's initial JavaScript, and the API Worker bundle (wasm included).
// Usage: node scripts/check-budgets.ts   (run after `pnpm build`)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type BudgetResult,
  evaluateEntry,
  evaluateRole,
  evaluateWorkerBundle,
  formatResult,
  gzipSize,
  isolationProblems,
  lazyJsFiles,
  type Manifest,
  type ModuleMap,
  type RoleBudget,
} from './lib/budgets.ts';

interface BudgetsConfig {
  web: {
    manifest: string;
    distDir: string;
    entries: Record<string, { initialJsGzipMaxBytes: number }>;
    roles: RoleBudget[];
    lazyChunkGzipMaxBytes: number;
    serviceWorker: string;
    modules: string;
  };
  api: { distDir: string; bundleGzipMaxBytes: number };
}

const config = JSON.parse(readFileSync('budgets.json', 'utf8')) as BudgetsConfig;
const missing = [
  config.web.manifest,
  config.web.modules,
  config.web.serviceWorker,
  config.api.distDir,
].filter((path) => !existsSync(path));
if (missing.length > 0) {
  process.stderr.write(
    `Budget check: ${missing.join(', ')} not found. Run \`pnpm build\` first.\n`,
  );
  process.exit(1);
}

const results: BudgetResult[] = [];
const manifest = JSON.parse(readFileSync(config.web.manifest, 'utf8')) as Manifest;
for (const [entry, budget] of Object.entries(config.web.entries)) {
  results.push(
    evaluateEntry(manifest, entry, budget.initialJsGzipMaxBytes, (file) =>
      readFileSync(join(config.web.distDir, file)),
    ),
  );
}
// Each role's first load, and every lazy chunk on its own (T0.7 plan P4.1).
const read = (file: string) => readFileSync(join(config.web.distDir, file));
for (const role of config.web.roles) {
  results.push(evaluateRole(manifest, 'index.html', role, read));
}
for (const file of lazyJsFiles(manifest, 'index.html')) {
  const gzipBytes = gzipSize(read(file));
  const maxBytes = config.web.lazyChunkGzipMaxBytes;
  // A role layout's own chunk is covered by its role budget too; it must still fit as a chunk.
  results.push({
    entry: `lazy ${file}`,
    files: [file],
    gzipBytes,
    maxBytes,
    ok: gzipBytes <= maxBytes,
  });
}
// No role's layout reaches another role's first load, the entry or the precache (design V8).
const isolation = isolationProblems(
  manifest,
  JSON.parse(readFileSync(config.web.modules, 'utf8')) as ModuleMap,
  'index.html',
  config.web.roles,
  readFileSync(config.web.serviceWorker, 'utf8'),
);
for (const problem of isolation) process.stderr.write(`FAIL isolation: ${problem}\n`);
results.push(
  evaluateWorkerBundle(
    'api worker bundle',
    readdirSync(config.api.distDir),
    config.api.bundleGzipMaxBytes,
    (file) => readFileSync(join(config.api.distDir, file)),
  ),
);

for (const result of results) process.stdout.write(`${formatResult(result)}\n`);
process.exitCode = results.every((result) => result.ok) && isolation.length === 0 ? 0 : 1;
