// The 400 weight's preload (T0.7 design V8): the page asks for it with the HTML, so with
// `font-display: optional` it is usually ready for the first paint. The 600 weight stays lazy.
// The file name is hashed, so the tag is added at build time from the bundle.

export const PRELOADED_FONT = /^assets\/waqar-arabic-400-[\w-]+\.woff2$/;

export interface PreloadTag {
  readonly tag: 'link';
  readonly attrs: Readonly<Record<string, string | boolean>>;
  readonly injectTo: 'head';
}

/** The preload tag for the bundle's 400 font. A build without it, or with two, is an error. */
export function fontPreloadTag(fileNames: readonly string[]): PreloadTag {
  const matches = fileNames.filter((name) => PRELOADED_FONT.test(name));
  if (matches.length !== 1) {
    throw new Error(`expected one 400-weight font in the bundle, found ${matches.length}`);
  }
  return {
    tag: 'link',
    // Fonts are fetched in CORS mode, so the preload must be too, or the browser fetches twice.
    attrs: {
      rel: 'preload',
      as: 'font',
      type: 'font/woff2',
      href: `/${matches[0]}`,
      crossorigin: true,
    },
    injectTo: 'head',
  };
}
