// Extracts every module specifier from TypeScript source for the architecture check (D-062).
// A small tokenizer skips comments, strings, template literals and regular expressions, so text that
// merely looks like an import is ignored. Any import-like token it cannot parse is reported, never
// skipped: the check fails closed.

export interface ImportRef {
  readonly specifier: string;
  readonly line: number;
  /** `url` is `new URL('<path>', import.meta.url)`: a module only when a bundler sees it. */
  readonly kind: 'import' | 'export' | 'dynamic' | 'url';
}

export interface ScanResult {
  readonly imports: readonly ImportRef[];
  /** Import-like constructs that could not be parsed, or that are never allowed (`require`). */
  readonly errors: readonly { readonly line: number; readonly message: string }[];
}

type Token =
  | { readonly type: 'word'; readonly value: string; readonly line: number }
  | { readonly type: 'punct'; readonly value: string; readonly line: number }
  | { readonly type: 'string'; readonly value: string; readonly line: number }
  | { readonly type: 'template'; readonly line: number };

const WORD_START = /[A-Za-z_$]/;
const WORD_PART = /[A-Za-z0-9_$]/;
const NUMBER_START = /[0-9]/;
const NUMBER_PART = /[0-9A-Za-z_.]/;

/** Keywords after which a `/` starts a regular expression rather than a division. */
const REGEX_AFTER_WORDS = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
]);

/** Whether the previous token ends an operand (so the next `/` divides and `<` compares). */
function operandBefore(previous: Token | undefined): boolean {
  if (previous === undefined) return false;
  if (previous.type === 'word') return !REGEX_AFTER_WORDS.has(previous.value);
  if (previous.type === 'punct') return /^[)\]}]$/.test(previous.value) || previous.value === 'jsx';
  return true;
}

const regexAllowed = (previous: Token | undefined): boolean => !operandBefore(previous);

const JSX_NAME = /[A-Za-z0-9_$.:-]/;
/** Words that start a module reference; never allowed in text the JSX reader skips. */
const MODULE_WORD = /\b(?:import|export|require)\b/;
/**
 * In a .tsx file, `<T,>`, `<T extends …>` and `<T = …>` open type parameters, not JSX, and are
 * tokenized as code. A bare `<T>(…)` is read as JSX: a real generic signature then fails closed,
 * and is written `<T,>(…)` or moved to a .ts file (P1 re-review).
 */
const TYPE_PARAMETERS = /^<\s*[A-Za-z_$][\w$]*\s*(?:,|extends\b|=(?!>))/;

/**
 * Tokenizes TypeScript source; returns undefined for an unterminated string, comment or JSX element.
 * With `jsx` (`.tsx` files), an element in expression position is skipped as one `jsx` token:
 * its tags, attribute strings and text are never code, and every `{ … }` inside it is tokenized as
 * code, so an import there is still found. Anything the JSX reader cannot follow fails closed.
 */
export function tokenize(
  source: string,
  options: { readonly jsx?: boolean } = {},
): Token[] | undefined {
  const tokens: Token[] = [];
  let line = 1;
  let i = 0;

  const readString = (quote: string): string | undefined => {
    let value = '';
    i += 1;
    while (i < source.length) {
      const char = source[i] as string;
      if (char === '\\') {
        value += source.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (char === '\n') return undefined;
      if (char === quote) {
        i += 1;
        return value;
      }
      value += char;
      i += 1;
    }
    return undefined;
  };

  /** Reads template text up to the closing backtick (true) or a `${` (false). */
  const readTemplateText = (): boolean | undefined => {
    while (i < source.length) {
      const char = source[i] as string;
      if (char === '\\') {
        i += 2;
        continue;
      }
      if (char === '\n') line += 1;
      if (char === '`') {
        i += 1;
        return true;
      }
      if (char === '$' && source[i + 1] === '{') {
        i += 2;
        return false;
      }
      i += 1;
    }
    return undefined;
  };

  /** Reads `{ … }` inside JSX as code; `i` is just past the `{`. */
  const readJsxExpression = (): boolean => {
    // The braces are tokens, so code inside judges a `<` or `/` against `{`, not an earlier attribute.
    tokens.push({ type: 'punct', value: '{', line });
    if (run(true) !== true) return false;
    tokens.push({ type: 'punct', value: '}', line });
    return true;
  };

  const skipJsxSpace = (): void => {
    while (i < source.length && /\s/.test(source[i] as string)) {
      if (source[i] === '\n') line += 1;
      i += 1;
    }
  };

  /** Text the JSX reader skips may never mention a module keyword, so no import can hide in it. */
  const skippedIsSafe = (text: string): boolean => !MODULE_WORD.test(text);

  /** Skips a comment inside a JSX tag; `i` is at its `/`. */
  const skipJsxComment = (): boolean => {
    if (source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      return true;
    }
    const close = source.indexOf('*/', i + 2);
    if (close === -1) return false;
    line += source.slice(i, close).split('\n').length - 1;
    i = close + 2;
    return true;
  };

  /** Reads one JSX element or fragment; `i` is at its `<`. */
  const readJsxElement = (): boolean => {
    i += 1;
    skipJsxSpace();
    const nameStart = i;
    while (i < source.length && JSX_NAME.test(source[i] as string)) i += 1;
    const name = source.slice(nameStart, i);
    const fragment = name === '';
    // Attributes, up to `>` or `/>`.
    for (;;) {
      skipJsxSpace();
      const c = source[i];
      if (c === undefined) return false;
      if (c === '/' && source[i + 1] === '>' && !fragment) {
        i += 2;
        return true;
      }
      if (c === '>') {
        i += 1;
        break;
      }
      if (fragment) return false;
      if (c === '/' && (source[i + 1] === '*' || source[i + 1] === '/')) {
        if (!skipJsxComment()) return false;
      } else if (c === '{') {
        i += 1;
        if (!readJsxExpression()) return false;
      } else if (c === '"' || c === "'") {
        const close = source.indexOf(c, i + 1);
        if (close === -1 || !skippedIsSafe(source.slice(i, close))) return false;
        line += source.slice(i, close).split('\n').length - 1;
        i = close + 1;
      } else if (c === '<') {
        if (!readJsxElement()) return false;
      } else if (JSX_NAME.test(c) || c === '=') {
        const wordStart = i;
        while (i < source.length && (JSX_NAME.test(source[i] as string) || source[i] === '='))
          i += 1;
        if (!skippedIsSafe(source.slice(wordStart, i))) return false;
      } else {
        return false;
      }
    }
    // Children: text, `{ … }`, nested elements, then the closing tag, whose name must match.
    let textStart = i;
    const textIsSafe = (): boolean => skippedIsSafe(source.slice(textStart, i));
    for (;;) {
      const c = source[i];
      if (c === undefined) return false;
      if (c === '\n') {
        line += 1;
        i += 1;
      } else if (c === '{') {
        if (!textIsSafe()) return false;
        i += 1;
        if (!readJsxExpression()) return false;
        textStart = i;
      } else if (c === '<' && source[i + 1] === '/') {
        if (!textIsSafe()) return false;
        const close = source.indexOf('>', i);
        if (close === -1 || source.slice(i + 2, close).trim() !== name) return false;
        i = close + 1;
        return true;
      } else if (c === '<') {
        if (!textIsSafe()) return false;
        if (!readJsxElement()) return false;
        textStart = i;
      } else {
        i += 1;
      }
    }
  };

  /** Tokenizes code; with `stopAtBrace`, returns true at the `}` that closes the current block. */
  function run(stopAtBrace: boolean): boolean | undefined {
    // Brace depth inside each open template literal's `${ … }` substitutions.
    const templateStack: number[] = [];
    let depth = 0;
    while (i < source.length) {
      const char = source[i] as string;
      const next = source[i + 1];
      if (char === '\n') {
        line += 1;
        i += 1;
      } else if (/\s/.test(char)) {
        i += 1;
      } else if (char === '/' && next === '/') {
        while (i < source.length && source[i] !== '\n') i += 1;
      } else if (char === '/' && next === '*') {
        const end = source.indexOf('*/', i + 2);
        if (end === -1) return undefined;
        line += source.slice(i, end).split('\n').length - 1;
        i = end + 2;
      } else if (char === "'" || char === '"') {
        const start = line;
        const value = readString(char);
        if (value === undefined) return undefined;
        tokens.push({ type: 'string', value, line: start });
      } else if (char === '`') {
        const start = line;
        i += 1;
        const closed = readTemplateText();
        if (closed === undefined) return undefined;
        if (!closed) templateStack.push(0);
        tokens.push({ type: 'template', line: start });
      } else if (char === '}' && templateStack.length > 0 && templateStack.at(-1) === 0) {
        templateStack.pop();
        i += 1;
        const closed = readTemplateText();
        if (closed === undefined) return undefined;
        if (!closed) templateStack.push(0);
      } else if (
        options.jsx === true &&
        char === '<' &&
        next !== undefined &&
        /[A-Za-z>]/.test(next) &&
        !operandBefore(tokens.at(-1)) &&
        !TYPE_PARAMETERS.test(source.slice(i, i + 200))
      ) {
        const start = line;
        if (!readJsxElement()) return undefined;
        tokens.push({ type: 'punct', value: 'jsx', line: start });
      } else if (char === '/' && regexAllowed(tokens.at(-1))) {
        let inClass = false;
        i += 1;
        while (i < source.length) {
          const c = source[i] as string;
          if (c === '\n') return undefined;
          if (c === '\\') i += 2;
          else {
            if (c === '[') inClass = true;
            else if (c === ']') inClass = false;
            else if (c === '/' && !inClass) break;
            i += 1;
          }
        }
        i += 1;
        while (i < source.length && WORD_PART.test(source[i] as string)) i += 1;
        tokens.push({ type: 'punct', value: 'regex', line });
      } else if (NUMBER_START.test(char)) {
        // A number literal is an operand, so a `/` after it is a division, not a regex.
        const start = i;
        while (i < source.length && NUMBER_PART.test(source[i] as string)) i += 1;
        tokens.push({ type: 'word', value: source.slice(start, i), line });
      } else if (WORD_START.test(char)) {
        const start = i;
        while (i < source.length && WORD_PART.test(source[i] as string)) i += 1;
        tokens.push({ type: 'word', value: source.slice(start, i), line });
      } else {
        if (templateStack.length > 0) {
          const top = templateStack.length - 1;
          if (char === '{') templateStack[top] = (templateStack[top] ?? 0) + 1;
          if (char === '}') templateStack[top] = (templateStack[top] ?? 0) - 1;
        } else if (stopAtBrace && char === '}' && depth === 0) {
          i += 1;
          return true;
        } else if (char === '{') {
          depth += 1;
        } else if (char === '}') {
          depth -= 1;
        }
        tokens.push({ type: 'punct', value: char, line });
        i += 1;
      }
    }
    return stopAtBrace || templateStack.length > 0 ? undefined : false;
  }

  return run(false) === false ? tokens : undefined;
}

const isPunct = (token: Token | undefined, value: string): boolean =>
  token?.type === 'punct' && token.value === value;
const isWord = (token: Token | undefined, value: string): boolean =>
  token?.type === 'word' && token.value === value;

/** Finds `from '<specifier>'` at the end of an import/export clause starting at `start`. */
function findFrom(tokens: readonly Token[], start: number): string | undefined {
  let depth = 0;
  for (let j = start; j < tokens.length; j += 1) {
    const token = tokens[j];
    if (isPunct(token, '{')) depth += 1;
    else if (isPunct(token, '}')) depth -= 1;
    else if (depth === 0 && isPunct(token, ';')) return undefined;
    else if (depth === 0 && isWord(token, 'from')) {
      const spec = tokens[j + 1];
      return spec?.type === 'string' ? spec.value : undefined;
    }
  }
  return undefined;
}

export function scanImports(source: string, options: { readonly jsx?: boolean } = {}): ScanResult {
  const tokens = tokenize(source, options);
  if (tokens === undefined) {
    return { imports: [], errors: [{ line: 0, message: 'could not tokenize the file' }] };
  }
  const imports: ImportRef[] = [];
  const errors: { line: number; message: string }[] = [];

  tokens.forEach((token, index) => {
    if (token.type !== 'word') return;
    const previous = tokens[index - 1];
    if (isPunct(previous, '.')) return; // a property such as `x.import` or `x.require`
    const next = tokens[index + 1];

    if (token.value === 'require' && isPunct(next, '(')) {
      errors.push({ line: token.line, message: 'require() is not allowed' });
    } else if (token.value === 'import') {
      if (isPunct(next, '.')) {
        // import.meta: a bundler glob pulls in modules no rule can see, so it is refused (D-100);
        // `new URL('<path>', import.meta.url)` is reported as a `url` reference.
        const property = tokens[index + 4];
        if (property?.type === 'word' && property.value.startsWith('glob')) {
          errors.push({ line: token.line, message: 'import.meta.glob is not allowed' });
        } else if (
          isWord(property, 'url') &&
          isPunct(previous, ',') &&
          tokens[index - 2]?.type === 'string' &&
          isPunct(tokens[index - 3], '(') &&
          isWord(tokens[index - 4], 'URL')
        ) {
          const spec = tokens[index - 2];
          if (spec?.type === 'string') {
            imports.push({ specifier: spec.value, line: token.line, kind: 'url' });
          }
        } else if (isWord(property, 'url')) {
          // Any other use (a template literal, a variable): the bundler may follow it unseen.
          imports.push({ specifier: '', line: token.line, kind: 'url' });
        }
        return;
      }
      if (isPunct(next, '(')) {
        const spec = tokens[index + 2];
        const after = tokens[index + 3];
        if (spec?.type === 'string' && (isPunct(after, ')') || isPunct(after, ','))) {
          imports.push({ specifier: spec.value, line: token.line, kind: 'dynamic' });
        } else {
          errors.push({ line: token.line, message: 'dynamic import() needs a literal specifier' });
        }
        return;
      }
      if (next?.type === 'string') {
        imports.push({ specifier: next.value, line: token.line, kind: 'import' });
        return;
      }
      const spec = findFrom(tokens, index + 1);
      if (spec === undefined) errors.push({ line: token.line, message: 'unparseable import' });
      else imports.push({ specifier: spec, line: token.line, kind: 'import' });
    } else if (token.value === 'export') {
      const isReexport =
        isPunct(next, '*') ||
        isPunct(next, '{') ||
        (isWord(next, 'type') &&
          (isPunct(tokens[index + 2], '{') || isPunct(tokens[index + 2], '*')));
      if (!isReexport) return;
      const spec = findFrom(tokens, index + 1);
      if (spec !== undefined) imports.push({ specifier: spec, line: token.line, kind: 'export' });
      else if (isPunct(next, '*')) errors.push({ line: token.line, message: 'unparseable export' });
    }
  });
  return { imports, errors };
}
