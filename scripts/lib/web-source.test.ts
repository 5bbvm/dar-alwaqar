import { describe, expect, it } from 'vitest';
import { checkWebSource, formatSourceFinding } from './web-source.ts';

const rules = (file: string, source: string) =>
  checkWebSource(file, source).map((finding) => `${finding.line}: ${finding.rule}`);

describe('checkWebSource: emoji (D-091)', () => {
  it.each([
    String.fromCodePoint(0x1f4da),
    String.fromCodePoint(0x2705),
    String.fromCodePoint(0x1f514),
  ])('rejects the emoji %s', (emoji) => {
    expect(rules('apps/web/src/ui/x.tsx', `const a = '${emoji}';`)).toEqual([
      '1: no emoji in the UI: use an icon (D-091)',
    ]);
  });

  it('accepts Arabic text, punctuation and digits', () => {
    expect(rules('apps/web/src/ui/x.tsx', "const a = 'دار الوقار «دخول»… 0–9 ×';")).toEqual([]);
  });

  it('checks the manifest and index.html too', () => {
    const emoji = String.fromCodePoint(0x1f54c);
    expect(rules('apps/web/index.html', `<title>${emoji}</title>`)).toHaveLength(1);
  });
});

describe('checkWebSource: physical sides (D-100)', () => {
  it.each([
    'ml-2',
    'mr-auto',
    'pl-4',
    'pr-0',
    '-ml-1',
    'left-0',
    'right-4',
    'border-l',
    'border-r-2',
    'rounded-l-lg',
    'rounded-tr',
    'scroll-ml-2',
    'float-left',
    'text-right',
    'md:pl-2',
  ])('rejects the utility %s', (utility) => {
    expect(rules('apps/web/src/ui/x.tsx', `<p className="p-2 ${utility} m-1" />`)).toEqual([
      '1: use a logical utility (ms/me/ps/pe/start/end) (D-100)',
    ]);
  });

  it.each([
    'ms-2 me-auto ps-4 pe-0 start-0 end-4 border-s rounded-s-lg text-start',
    'ChevronLeft',
    'const right = true;',
    'leftover-x',
    'ml',
  ])('accepts %s', (text) => {
    expect(rules('apps/web/src/ui/x.tsx', `<p className="${text}" />`)).toEqual([]);
  });

  it.each([
    'margin-left: 0;',
    'padding-right: 1rem;',
    'left: 0;',
    'right:0;',
    'border-left: 1px solid;',
    'text-align: right;',
    'float: left;',
  ])('rejects the CSS declaration %s', (declaration) => {
    expect(rules('apps/web/src/ui/x.css', `  ${declaration}`)).toEqual([
      '1: use a logical CSS property, not left/right (D-100)',
    ]);
  });

  it.each([
    'margin-inline-start: 0;',
    'inset-inline-end: 0;',
    'text-align: start;',
    '/* left: is not allowed */',
  ])('accepts the CSS %s', (declaration) => {
    expect(rules('apps/web/src/ui/x.css', declaration)).toEqual([]);
  });

  it('formats a finding with its location and text', () => {
    const [finding] = checkWebSource('a.css', '  left: 0;');
    expect(finding && formatSourceFinding(finding)).toBe(
      'a.css:1: use a logical CSS property, not left/right (D-100)\n  left: 0;',
    );
  });
});
