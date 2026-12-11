// The app icon's typographic mark (design §5, D-091: «و» in a rounded square, in primary green),
// until the centre's logo replaces the SVG sources in scripts/icon/ (plan S19).
import type { GlyphOutline } from './glyph-path.ts';
import { svgPath } from './glyph-path.ts';

export const ICON_SIZE = 512;
/** The app's name, as in the manifest and the page title (a test keeps them in step). */
export const ICON_TITLE = 'دار الوقار';
/** The primary and its ink, as in ui/tokens.css (a test keeps them in step). */
export const ICON_BACKGROUND = '#1f5c46';
export const ICON_INK = '#ffffff';
/** The mark's larger side as a share of the icon: inside the maskable safe circle (80%). */
export const MARK_SHARE = 0.5;
/** The corner radius of the rounded square, as a share of the icon. */
export const CORNER_SHARE = 0.22;

/**
 * The icon as SVG. `shape: 'rounded'` is the "any" icon, with transparent corners;
 * `shape: 'full'` fills the square, for maskable icons and iOS, which apply their own mask.
 */
export function iconSvg(outline: GlyphOutline, shape: 'rounded' | 'full'): string {
  const { xMin, yMin, xMax, yMax } = outline.bounds;
  const scale = (ICON_SIZE * MARK_SHARE) / Math.max(xMax - xMin, yMax - yMin);
  const centreX = (xMin + xMax) / 2;
  const centreY = (yMin + yMax) / 2;
  const half = ICON_SIZE / 2;
  const path = svgPath(outline, (point) => [
    half + (point.x - centreX) * scale,
    half - (point.y - centreY) * scale,
  ]);
  const radius = shape === 'rounded' ? ICON_SIZE * CORNER_SHARE : 0;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}">`,
    `<title>${ICON_TITLE}</title>`,
    `<rect width="${ICON_SIZE}" height="${ICON_SIZE}" rx="${radius}" fill="${ICON_BACKGROUND}"/>`,
    `<path d="${path}" fill="${ICON_INK}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

/** The committed PNG icons: each file, its size in pixels, and its SVG source. */
export const ICON_FILES = [
  { file: 'icon-192.png', size: 192, source: 'mark.svg' },
  { file: 'icon-512.png', size: 512, source: 'mark.svg' },
  { file: 'icon-maskable-512.png', size: 512, source: 'mark-maskable.svg' },
  { file: 'apple-touch-icon.png', size: 180, source: 'mark-maskable.svg' },
] as const;
