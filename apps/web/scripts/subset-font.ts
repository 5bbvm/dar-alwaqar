// Subsets IBM Plex Sans Arabic for the app and renames it "Waqar Arabic" (D-091, D-100, D-101 item 2).
// Reproducible: run it on the official release (@ibm/plex-sans-arabic 1.1.0, fonts/complete/woff2)
// and commit the output, next to which OFL.txt must stay.
// Usage: node apps/web/scripts/subset-font.ts <release woff2 folder> <output folder>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import subsetFont from 'subset-font';
import { NAME_IDS, renameFont } from './lib/font-names.ts';
import { SUBSET_RANGES, subsetText } from './lib/font-subset.ts';

const [source, output] = process.argv.slice(2);
if (source === undefined || output === undefined) {
  process.stderr.write(
    'Usage: node apps/web/scripts/subset-font.ts <woff2 folder> <output folder>\n',
  );
  process.exit(2);
}
const text = subsetText(SUBSET_RANGES);
const preserveNameIds = [...NAME_IDS];
for (const [style, weight] of [
  ['Regular', '400'],
  ['SemiBold', '600'],
] as const) {
  const input = readFileSync(join(source, `IBMPlexSansArabic-${style}.woff2`));
  // Pass 1 subsets to an uncompressed font, whose name table is rewritten; pass 2 only compresses
  // (same text, so no glyph is dropped) and keeps the rewritten names.
  const sfnt = await subsetFont(input, text, { targetFormat: 'truetype', preserveNameIds });
  // fontverter detects the format only on a Node Buffer.
  const renamed = Buffer.from(renameFont(sfnt, style));
  const subset = await subsetFont(renamed, text, { targetFormat: 'woff2', preserveNameIds });
  const file = join(output, `waqar-arabic-${weight}.woff2`);
  writeFileSync(file, subset);
  process.stdout.write(`${file}: ${subset.length} bytes\n`);
}
