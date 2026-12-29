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
    expect(rules('apps/web/src/x/strings.ts', "const a = 'دار الوقار «دخول»… 0–9 ×';")).toEqual([]);
  });

  it('checks the manifest and index.html too', () => {
    const emoji = String.fromCodePoint(0x1f54c);
    expect(rules('apps/web/index.html', `<title>${emoji}</title>`)).toHaveLength(1);
  });
});

describe('checkWebSource: Arabic text (D-117)', () => {
  const RULE = '1: put the text in a strings.ts catalogue (D-117)';

  it.each([
    "const a = 'دخول';",
    '<p>دخول</p>',
    "f('دخول'); // the button",
    "/* x */ 'دخول'",
    '{/* c */} دخول',
    "const a = 'a // دخول';",
    "const a = '/* دخول */';",
    " */ const a = 'دخول';",
    String.raw`const a = '\u0627\u0644';`,
    String.raw`const a = '\u{627}';`,
  ])('rejects %s', (source) => {
    expect(rules('apps/web/src/roles/admin/x.tsx', source)).toEqual([RULE]);
  });

  it('accepts the escapes of Arabic digits, which format.ts converts', () => {
    const source = String.raw`value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, west)`;
    expect(rules('apps/web/src/platform/i18n/format.ts', source)).toEqual([]);
  });

  it.each([
    '// Shows «دخول»',
    ' * «دخول» stays on one line',
    '{/* «دخول» */}',
    'const a = 1; // «دخول»',
    'const a = 1; /* «دخول» */',
  ])('accepts a comment: %s', (source) => {
    expect(rules('apps/web/src/roles/admin/x.tsx', source)).toEqual([]);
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

describe('checkWebSource: review probes (T0.7 P1)', () => {
  const count = (file: string, source: string) => checkWebSource(file, source).length;

  it.each([
    ['keycap', 'const a = "1\uFE0F\u20E3";'],
    ['flag', 'const a = "\u{1F1EF}\u{1F1F4}";'],
    ['skin tone', 'const a = "\u{1F3FD}";'],
    ['escaped', "const a = '\\u{1F600}';"],
    ['surrogate escape', "const a = '\\uD83D\\uDE00';"],
  ])('finds an emoji: %s', (_name, source) => {
    expect(count('apps/web/src/x.tsx', source)).toBe(1);
  });

  it.each([
    'ml-(--gap)',
    'left-(--x)',
    '!ml-2',
    'origin-left',
    'origin-top-left',
    'bg-left',
    'object-right',
    'bg-linear-to-r',
    'bg-gradient-to-l',
    'mask-l-from-50%',
  ])('finds the physical utility %s', (utility) => {
    expect(count('apps/web/src/x.tsx', `<p className="a ${utility}" />`)).toBe(1);
  });

  it.each([
    'style={{ marginLeft: 8 }}',
    'style={{ left: 0 }}',
    "style={{ textAlign: 'right' }}",
    'style={{ borderTopLeftRadius: 4 }}',
  ])('finds the physical inline style %s', (style) => {
    expect(count('apps/web/src/x.tsx', `<p ${style} />`)).toBe(1);
  });

  it.each([
    'a { border-left-width: 1px; }',
    'a { border-left-color: red; }',
    'a { border-top-left-radius: 4px; }',
    'a { background-position: left; }',
    'a { transform-origin: left top; }',
    'a { @apply ml-2; }',
  ])('finds the physical CSS %s', (css) => {
    expect(count('apps/web/src/ui/x.css', css)).toBe(1);
  });

  it('keeps logical forms, ternaries and pseudo-classes', () => {
    expect(
      count(
        'apps/web/src/x.tsx',
        '<p className="ms-2 pe-(--gap) start-0 text-start origin-center" style={{ marginInlineStart: 8 }} />',
      ),
    ).toBe(0);
    expect(count('apps/web/src/x.tsx', 'const side = isRtl ? right : left;')).toBe(0);
    expect(count('apps/web/src/ui/x.css', 'a:hover { inset-inline-start: 0; }')).toBe(0);
  });
});

describe('checkWebSource: re-review probes', () => {
  it('finds a physical key on its own line of a style object', () => {
    expect(checkWebSource('apps/web/src/x.tsx', 'const s = {\n  left: 0,\n};')).toHaveLength(1);
  });

  it('accepts custom properties whose name holds a side', () => {
    expect(checkWebSource('apps/web/src/ui/x.css', 'a { --gap-left: 1px; }')).toEqual([]);
  });
});
