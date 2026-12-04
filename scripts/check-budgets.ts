// Fails when a bundle exceeds its gzip budget (ARCHITECTURE §Performance budgets, D-064): each web
// entry's initial JavaScript, and the API Worker bundle (wasm included).
// Usage: node scripts/check-budgets.ts   (run after `pnpm build`)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type BudgetResult,
  evaluateEntry,
  evaluateWorkerBundle,
  formatResult,
  type Manifest,
} from './lib/budgets.ts';

interface BudgetsConfig {
  web: {
    manifest: string;
    distDir: string;
    entries: Record<string, { initialJsGzipMaxBytes: number }>;
  };
  api: { distDir: string; bundleGzipMaxBytes: number };
}

const config = JSON.parse(readFileSync('budgets.json', 'utf8')) as BudgetsConfig;
const missing = [config.web.manifest, config.api.distDir].filter((path) => !existsSync(path));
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
results.push(
  evaluateWorkerBundle(
    'api worker bundle',
    readdirSync(config.api.distDir),
    config.api.bundleGzipMaxBytes,
    (file) => readFileSync(join(config.api.distDir, file)),
  ),
);

for (const result of results) process.stdout.write(`${formatResult(result)}\n`);
process.exitCode = results.every((result) => result.ok) ? 0 : 1;
