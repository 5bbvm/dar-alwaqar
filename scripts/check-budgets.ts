// Fails when an entry's initial JavaScript exceeds its gzip budget (ARCHITECTURE §Performance budgets).
// Usage: node scripts/check-budgets.ts   (run after `pnpm build`)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateEntry, formatResult, type Manifest } from './lib/budgets.ts';

interface BudgetsConfig {
  web: {
    manifest: string;
    distDir: string;
    entries: Record<string, { initialJsGzipMaxBytes: number }>;
  };
}

const config = JSON.parse(readFileSync('budgets.json', 'utf8')) as BudgetsConfig;
const { manifest: manifestPath, distDir, entries } = config.web;

if (!existsSync(manifestPath)) {
  process.stderr.write(`Budget check: ${manifestPath} not found. Run \`pnpm build\` first.\n`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
let failed = false;
for (const [entry, budget] of Object.entries(entries)) {
  const result = evaluateEntry(manifest, entry, budget.initialJsGzipMaxBytes, (file) =>
    readFileSync(join(distDir, file)),
  );
  process.stdout.write(`${formatResult(result)}\n`);
  if (!result.ok) failed = true;
}
process.exitCode = failed ? 1 : 0;
