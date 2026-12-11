import { describe, expect, it } from 'vitest';
import { fontPreloadTag } from './font-preload.ts';

describe('fontPreloadTag (design V8)', () => {
  it('preloads only the 400 weight, in CORS mode', () => {
    const tag = fontPreloadTag([
      'assets/index-a.js',
      'assets/waqar-arabic-400-DOS_x-1.woff2',
      'assets/waqar-arabic-600-B.woff2',
    ]);
    expect(tag).toEqual({
      tag: 'link',
      attrs: {
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        href: '/assets/waqar-arabic-400-DOS_x-1.woff2',
        crossorigin: true,
      },
      injectTo: 'head',
    });
  });

  it('fails the build when the font is missing or ambiguous', () => {
    expect(() => fontPreloadTag(['assets/waqar-arabic-600-B.woff2'])).toThrow('found 0');
    expect(() =>
      fontPreloadTag(['assets/waqar-arabic-400-A.woff2', 'assets/waqar-arabic-400-B.woff2']),
    ).toThrow('found 2');
  });
});
