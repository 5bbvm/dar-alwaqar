// Subsets IBM Plex Sans Arabic for the app (D-091, D-100). Reproducible: run it on the official
// release (@ibm/plex-sans-arabic 1.1.0, fonts/complete/woff2) and commit the output.
// Usage: node apps/web/scripts/subset-font.ts <release woff2 folder> <output folder>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import subsetFont from 'subset-font';
import { SUBSET_RANGES, subsetText } from './lib/font-subset.ts';

const [source, output] = process.argv.slice(2);
if (source === undefined || output === undefined) {
  process.stderr.write(
    'Usage: node apps/web/scripts/subset-font.ts <woff2 folder> <output folder>\n',
  );
  process.exit(2);
}
const text = subsetText(SUBSET_RANGES);
for (const weight of ['Regular', 'SemiBold']) {
  const input = readFileSync(join(source, `IBMPlexSansArabic-${weight}.woff2`));
  const subset = await subsetFont(input, text, { targetFormat: 'woff2' });
  const file = join(output, `plex-arabic-${weight === 'Regular' ? '400' : '600'}.woff2`);
  writeFileSync(file, subset);
  process.stdout.write(`${file}: ${subset.length} bytes\n`);
}
