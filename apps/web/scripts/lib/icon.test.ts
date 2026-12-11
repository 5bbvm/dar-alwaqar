import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GlyphOutline } from './glyph-path.ts';
import {
  ICON_BACKGROUND,
  ICON_FILES,
  ICON_INK,
  ICON_SIZE,
  ICON_TITLE,
  iconSvg,
  MARK_SHARE,
} from './icon.ts';

const web = (relative: string) => fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const text = (relative: string) => readFileSync(web(relative), 'utf8');

/** A PNG's width, height and colour type, from its IHDR chunk. */
function pngHeader(relative: string) {
  const data = readFileSync(web(relative));
  expect(data.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect(data.subarray(12, 16).toString('latin1')).toBe('IHDR');
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), colourType: data[25] };
}

const SQUARE: GlyphOutline = {
  contours: [
    [
      { x: 0, y: 0, onCurve: true },
      { x: 200, y: 0, onCurve: true },
      { x: 200, y: 100, onCurve: true },
    ],
  ],
  bounds: { xMin: 0, yMin: 0, xMax: 200, yMax: 100 },
};

describe('iconSvg', () => {
  it('centres the mark at its share of the icon, y pointing down', () => {
    const svg = iconSvg(SQUARE, 'full');
    // 200 units → 256 px, so the scale is 1.28 and the mark spans x 128-384, y 192-320.
    expect(svg).toContain('d="M128 320L384 320L384 192L128 320Z"');
    expect(256 / ICON_SIZE).toBe(MARK_SHARE);
  });

  it('rounds the corners only for the "any" icon', () => {
    expect(iconSvg(SQUARE, 'rounded')).toMatch(/rx="112\.64"/);
    expect(iconSvg(SQUARE, 'full')).toContain('rx="0"');
  });

  it('keeps the mark inside the maskable safe circle (80% of the icon)', () => {
    expect(Math.SQRT2 * MARK_SHARE).toBeLessThanOrEqual(0.8);
  });

  it('uses the primary and its ink from the design tokens', () => {
    const tokens = text('src/ui/tokens.css');
    expect(tokens).toContain(`--color-primary: ${ICON_BACKGROUND};`);
    expect(tokens).toContain(`--color-primary-ink: ${ICON_INK};`);
  });
});

describe('the committed icons', () => {
  it.each(ICON_FILES)('$file is a $size px PNG with its SVG source', ({ file, size, source }) => {
    expect(pngHeader(`public/icons/${file}`)).toMatchObject({ width: size, height: size });
    expect(existsSync(web(`scripts/icon/${source}`))).toBe(true);
  });

  it('draws every SVG source as outlines, with no text or external reference', () => {
    for (const source of new Set(ICON_FILES.map(({ source }) => source))) {
      const svg = text(`scripts/icon/${source}`);
      expect(svg).toMatch(/<path d="M/);
      expect(svg).not.toMatch(/<text|<image|href=|font-family|@font-face/);
    }
  });
});

describe('the web app manifest (§10)', () => {
  const manifest = JSON.parse(text('public/manifest.webmanifest')) as {
    name: string;
    short_name: string;
    lang: string;
    dir: string;
    id: string;
    start_url: string;
    scope: string;
    display: string;
    theme_color: string;
    background_color: string;
    icons: { src: string; sizes: string; type: string; purpose: string }[];
  };

  it('installs as a right-to-left Arabic standalone app over the whole origin', () => {
    expect(manifest).toMatchObject({
      lang: 'ar',
      dir: 'rtl',
      id: '/',
      start_url: '/',
      scope: '/',
      display: 'standalone',
    });
  });

  it('uses the primary as its theme and the surface as its background', () => {
    const tokens = text('src/ui/tokens.css');
    expect(tokens).toContain(`--color-primary: ${manifest.theme_color};`);
    expect(tokens).toContain(`--color-surface: ${manifest.background_color};`);
    expect(text('index.html')).toContain(
      `<meta name="theme-color" content="${manifest.theme_color}" />`,
    );
  });

  it('names the app as the page and the icon sources do', () => {
    expect(manifest.name).toBe(ICON_TITLE);
    expect(manifest.short_name).toBe(ICON_TITLE);
    expect(text('index.html')).toContain(`<title>${ICON_TITLE}</title>`);
    for (const { source } of ICON_FILES) {
      expect(text(`scripts/icon/${source}`)).toContain(`<title>${ICON_TITLE}</title>`);
    }
  });

  it('lists the 192 and 512 icons and a maskable 512, each a committed PNG of that size', () => {
    expect(manifest.icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`)).toEqual([
      '192x192 any',
      '512x512 any',
      '512x512 maskable',
    ]);
    for (const icon of manifest.icons) {
      const [width] = icon.sizes.split('x').map(Number);
      expect(icon.type).toBe('image/png');
      expect(icon.src).toMatch(/^\/icons\/[a-z0-9-]+\.png$/);
      expect(pngHeader(`public${icon.src}`)).toMatchObject({ width, height: width });
    }
  });

  it('is linked from the page, with credentials so it installs behind Access (S20)', () => {
    const html = text('index.html');
    expect(html).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />',
    );
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
    expect(html).toContain('<link rel="icon" type="image/png" href="/icons/icon-192.png" />');
  });
});
