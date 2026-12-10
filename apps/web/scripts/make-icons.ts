// Makes the app icons (T0.7 plan, S19). Run by hand; the outputs are committed.
// Usage: node apps/web/scripts/make-icons.ts [<IBMPlexSansArabic-SemiBold.ttf>]
// With the font (the official release, as in subset-font.ts), it first redraws the SVG sources in
// scripts/icon/ from the font's «و». Without it, it only rasterises the existing sources, which is
// how the centre's logo is adopted: replace the SVGs, then run this. Rendering uses the installed
// Chrome through Playwright, so nothing is downloaded.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { glyphOutline } from './lib/glyph-path.ts';
import { ICON_FILES, iconSvg } from './lib/icon.ts';

const sources = new URL('./icon/', import.meta.url);
const output = new URL('../public/icons/', import.meta.url);
const [font] = process.argv.slice(2);

if (font !== undefined) {
  const outline = glyphOutline(new Uint8Array(readFileSync(font)), 0x0648);
  writeFileSync(new URL('mark.svg', sources), iconSvg(outline, 'rounded'));
  writeFileSync(new URL('mark-maskable.svg', sources), iconSvg(outline, 'full'));
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const { file, size, source } of ICON_FILES) {
    const svg = readFileSync(new URL(source, sources), 'utf8');
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
    await page.setContent(`<body style="margin:0">${sized}</body>`);
    const png = await page.locator('svg').screenshot({ omitBackground: true });
    writeFileSync(new URL(file, output), png);
    process.stdout.write(`${fileURLToPath(new URL(file, output))}: ${png.length} bytes\n`);
    await page.close();
  }
} finally {
  await browser.close();
}
