// Usage (from apps/api):
//   node scripts/blocklist.ts <wordlist.txt> --sha256 <pinned checksum> --source <name> --out migrations/NNNN_password_blocklist_data.sql
// Repeat --out to split the keys over several migrations: a migration is sent as one request, and
// the size Cloudflare accepts is not documented.
// Turns an approved wordlist into the data migration for `password_blocklist` (D-076). The
// wordlist itself is never committed; only the generated keys are. Lock the result afterwards with
// `pnpm --filter @dar-alwaqar/api migrations:lock`.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import {
  assertChecksum,
  keysFor,
  parseWordlist,
  renderMigration,
  splitKeys,
} from './lib/blocklist.ts';
import { isBlocklistData } from './lib/migrations.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sha256: { type: 'string' },
    source: { type: 'string' },
    out: { type: 'string', multiple: true },
  },
});
const [input] = positionals;
const { sha256, source, out } = values;
if (
  input === undefined ||
  sha256 === undefined ||
  source === undefined ||
  out === undefined ||
  !out.every((path) => isBlocklistData(basename(path)))
) {
  process.stderr.write(
    'Usage: node scripts/blocklist.ts <wordlist.txt> --sha256 <hex> --source <name> --out migrations/NNNN_password_blocklist_data.sql\n',
  );
  process.exit(2);
}

const bytes = readFileSync(input);
assertChecksum(bytes, sha256);
const keys = await keysFor(parseWordlist(new TextDecoder().decode(bytes)));
splitKeys(keys, out.length).forEach((part, index) => {
  const path = out[index] as string;
  const label = out.length === 1 ? '' : ` Part ${index + 1} of ${out.length}.`;
  writeFileSync(path, renderMigration(part, source, label));
  process.stdout.write(`Wrote ${part.length} keys to ${path}.\n`);
});
