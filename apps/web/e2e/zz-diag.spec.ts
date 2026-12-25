// Temporary diagnosis: how many times the server restarts after one file change. Never merged.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';

const worker = new URL('../dist/sw.js', import.meta.url);
const lines = () =>
  readFileSync(join(process.env['DAR_E2E_STATE'] ?? '', 'server.log'), 'utf8')
    .split('\n')
    .filter((line) => /Reloading|updated and ready|restart/i.test(line));

test('restarts per change', async () => {
  test.setTimeout(300_000);
  const original = readFileSync(worker, 'utf8');
  for (let n = 0; n < 45; n += 1) {
    const before = lines().length;
    const start = Date.now();
    writeFileSync(worker, n % 2 === 0 ? `${original}\n// ${start}\n` : original);
    const seen: string[] = [];
    while (Date.now() - start < 4000) {
      const now = lines().slice(before);
      for (const line of now.slice(seen.length))
        seen.push(`${Date.now() - start}:${line.trim().slice(0, 60)}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const ready = seen.filter((line) => line.includes('ready')).length;
    process.stdout.write(`CHANGE ${n} ready=${ready} ${seen.join(' | ')}\n`);
  }
  writeFileSync(worker, original);
});
