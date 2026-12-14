// WCAG 2.2 AA contrast for every pair the design uses (T0.7 design V1, V10): 4.5:1 for text,
// 3:1 for UI parts. Reads the tokens from tokens.css, so an edit there is checked.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const token = (name: string): string => {
  const match = new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6});`).exec(css);
  if (match?.[1] === undefined) throw new Error(`token ${name} not found`);
  return match[1];
};

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const TEXT = 4.5;
const UI = 3;
const PAIRS: ReadonlyArray<readonly [string, string, number]> = [
  ['ink', 'surface', TEXT],
  ['ink', 'surface-raised', TEXT],
  ['ink-muted', 'surface', TEXT],
  ['ink-muted', 'surface-raised', TEXT],
  ['primary-ink', 'primary', TEXT],
  ['primary-ink', 'primary-waiting', TEXT],
  ['primary', 'surface', TEXT],
  ['primary', 'surface-raised', TEXT],
  ['danger', 'surface', TEXT],
  ['danger', 'surface-raised', TEXT],
  // The danger button's label (T0.7b design 4.7).
  ['primary-ink', 'danger', TEXT],
  // A busy or disabled danger button (P3 review).
  ['primary-ink', 'ink-muted', TEXT],
  ['placeholder', 'surface-raised', TEXT],
  ['line-strong', 'surface', UI],
  ['line-strong', 'surface-raised', UI],
  ['focus', 'surface', UI],
  ['focus', 'surface-raised', UI],
  // The accent marks the active tab: a UI part (design §2).
  ['accent', 'surface', UI],
  ['accent', 'surface-raised', UI],
];

describe('design token contrast (WCAG 2.2 AA)', () => {
  it.each(PAIRS)('%s on %s reaches %d:1', (foreground, background, minimum) => {
    expect(contrast(token(foreground), token(background))).toBeGreaterThanOrEqual(minimum);
  });

  it('computes the reference ratio for black on white', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });
});
