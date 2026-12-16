// A strict JSONC reader for the token jobs (T0.8a plan §3.2 step 4). It accepts JSON plus `//` and
// `/* */` comments, trailing commas and a leading BOM, and nothing else. Unlike JSON.parse it refuses
// duplicate keys at any depth, so it can never see a different value than wrangler's parser for the
// same key. Node built-ins only (the scripts/deploy rule, D-105).

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export class JsoncError extends Error {
  override readonly name = 'JsoncError';
}

export function parseJsonc(text: string): JsonValue {
  let at = text.startsWith('﻿') ? 1 : 0;

  const fail = (what: string): never => {
    const line = text.slice(0, at).split('\n').length;
    throw new JsoncError(`${what} at line ${line}`);
  };

  const skip = (): void => {
    for (;;) {
      const char = text[at];
      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
        at += 1;
      } else if (char === '/' && text[at + 1] === '/') {
        // A line comment ends at LF or CR, as in wrangler's own JSONC scanner.
        while (at < text.length && text[at] !== '\n' && text[at] !== '\r') at += 1;
      } else if (char === '/' && text[at + 1] === '*') {
        const end = text.indexOf('*/', at + 2);
        if (end === -1) fail('unterminated comment');
        at = end + 2;
      } else {
        return;
      }
    }
  };

  const string = (): string => {
    const start = at;
    at += 1;
    for (;;) {
      const char = text[at];
      if (char === undefined || char === '\n' || char === '\r') fail('unterminated string');
      if (char === '"') break;
      if (char === '\\') at += 1;
      at += 1;
    }
    at += 1;
    try {
      return JSON.parse(text.slice(start, at)) as string;
    } catch {
      return fail('invalid string');
    }
  };

  const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

  const value = (): JsonValue => {
    skip();
    const char = text[at];
    if (char === '{') return object();
    if (char === '[') return array();
    if (char === '"') return string();
    for (const [word, result] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (text.startsWith(word, at)) {
        at += word.length;
        return result;
      }
    }
    NUMBER.lastIndex = at;
    const match = NUMBER.exec(text);
    if (match !== null) {
      at += match[0].length;
      return Number(match[0]);
    }
    return fail('unexpected input');
  };

  const object = (): JsonValue => {
    at += 1;
    const result: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
    const seen = new Set<string>();
    for (;;) {
      skip();
      if (text[at] === '}') {
        at += 1;
        return result;
      }
      if (text[at] !== '"') fail('expected a key');
      const key = string();
      if (seen.has(key)) fail(`duplicate key "${key}"`);
      seen.add(key);
      skip();
      if (text[at] !== ':') fail('expected ":"');
      at += 1;
      result[key] = value();
      skip();
      if (text[at] === ',') at += 1;
      else if (text[at] !== '}') fail('expected "," or "}"');
    }
  };

  const array = (): JsonValue => {
    at += 1;
    const result: JsonValue[] = [];
    for (;;) {
      skip();
      if (text[at] === ']') {
        at += 1;
        return result;
      }
      result.push(value());
      skip();
      if (text[at] === ',') at += 1;
      else if (text[at] !== ']') fail('expected "," or "]"');
    }
  };

  const result = value();
  skip();
  if (at !== text.length) fail('trailing input');
  return result;
}

/** The value as a plain object, or undefined. */
export const asObject = (
  value: JsonValue | undefined,
): { readonly [key: string]: JsonValue } | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as { readonly [key: string]: JsonValue })
    : undefined;
