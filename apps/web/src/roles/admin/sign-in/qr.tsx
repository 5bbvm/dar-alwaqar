// The authenticator-app QR code (T0.7b, design 4.3): the library computes the module matrix, and the
// code is drawn here as one SVG path through React. No markup string, no image or data: URL, so the
// CSP and Trusted Types are untouched (design §7). Dark on white with a 4-module quiet zone.

import { correction, generate } from 'lean-qr';
import { useMemo } from 'react';

export const QUIET_ZONE = 4;

/** The matrix as one path: each run of dark modules in a row is one rectangle. */
export function qrPath(size: number, dark: (x: number, y: number) => boolean): string {
  const parts: string[] = [];
  for (let y = 0; y < size; y += 1) {
    let x = 0;
    while (x < size) {
      if (!dark(x, y)) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < size && dark(x, y)) x += 1;
      parts.push(`M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${x - start}v1h-${x - start}z`);
    }
  }
  return parts.join('');
}

export function QrCode({ value, label }: { readonly value: string; readonly label: string }) {
  // Built once per value, not on every keystroke in the form beside it.
  const { size, d } = useMemo(() => {
    const code = generate(value, { minCorrectionLevel: correction.M });
    return { size: code.size, d: qrPath(code.size, (x, y) => code.get(x, y)) };
  }, [value]);
  const extent = size + QUIET_ZONE * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${extent} ${extent}`}
      width={200}
      height={200}
      shapeRendering="crispEdges"
      className="block"
    >
      <rect width={extent} height={extent} fill="#ffffff" />
      <path d={d} fill="#000000" />
    </svg>
  );
}
