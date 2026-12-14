import { render, screen } from '@testing-library/react';
import { correction, generate } from 'lean-qr';
import { describe, expect, it } from 'vitest';
import { TOTP } from '../../../testing/api.ts';
import { QrCode, QUIET_ZONE, qrPath } from './qr.tsx';

/** The modules a path paints, read back from its `M x y h w v1 h-w z` runs. */
function painted(path: string): Set<string> {
  const cells = new Set<string>();
  for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    for (let dx = 0; dx < Number(w); dx += 1) cells.add(`${Number(x) + dx},${Number(y)}`);
  }
  return cells;
}

describe('the QR code', () => {
  it('paints exactly the dark modules, offset by the quiet zone', () => {
    const code = generate(TOTP.uri);
    const expected = new Set<string>();
    for (let y = 0; y < code.size; y += 1) {
      for (let x = 0; x < code.size; x += 1) {
        if (code.get(x, y)) expected.add(`${x + QUIET_ZONE},${y + QUIET_ZONE}`);
      }
    }
    const path = qrPath(code.size, (x, y) => code.get(x, y));
    expect(path).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/);
    expect(painted(path)).toEqual(expected);
  });

  it('joins a row run into one rectangle', () => {
    expect(qrPath(3, (_x, y) => y === 1)).toBe(`M4 5h3v1h-3z`);
    expect(qrPath(2, () => false)).toBe('');
  });

  it('renders a labelled image with a light background and a quiet zone', () => {
    render(<QrCode value={TOTP.uri} label="رمز" />);
    const image = screen.getByRole('img', { name: 'رمز' });
    const size = generate(TOTP.uri, { minCorrectionLevel: correction.M }).size;
    expect(image.getAttribute('viewBox')).toBe(`0 0 ${size + 8} ${size + 8}`);
    expect(image.querySelector('rect')?.getAttribute('fill')).toBe('#ffffff');
  });
});
