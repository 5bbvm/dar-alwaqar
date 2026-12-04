// Usage (from apps/api):
//   node scripts/blocklist.ts <wordlist.txt> --sha256 <pinned checksum> --source <name> --out migrations/NNNN_password_blocklist_data.sql
// Turns an approved wordlist into the data migration for `password_blocklist` (D-076). The
// wordlist itself is never committed; only the generated keys are. Lock the result afterwards with
// `pnpm --filter @dar-alwaqar/api migrations:lock`.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { assertChecksum, keysFor, parseWordlist, renderMigration } from './lib/blocklist.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sha256: { type: 'string' },
    source: { type: 'string' },
    out: { type: 'string' },
  },
});
const [input] = positionals;
const { sha256, source, out } = values;
if (
  input === undefined ||
  sha256 === undefined ||
  source === undefined ||
  out === undefined ||
  !/^\d{4}_password_blocklist_data\.sql$/.test(basename(out))
) {
  process.stderr.write(
    'Usage: node scripts/blocklist.ts <wordlist.txt> --sha256 <hex> --source <name> --out migrations/NNNN_password_blocklist_data.sql\n',
  );
  process.exit(2);
}

const bytes = readFileSync(input);
assertChecksum(bytes, sha256);
const keys = await keysFor(parseWordlist(new TextDecoder().decode(bytes)));
writeFileSync(out, renderMigration(keys, source));
process.stdout.write(`Wrote ${keys.length} keys to ${out}.\n`);
