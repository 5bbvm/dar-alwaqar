// The one function of `subset-font` (no published types) used by subset-font.ts.
declare module 'subset-font' {
  export default function subsetFont(
    font: Uint8Array,
    text: string,
    options?: {
      targetFormat?: 'woff2' | 'woff' | 'truetype' | 'sfnt';
      preserveNameIds?: readonly number[];
    },
  ): Promise<Uint8Array>;
}
