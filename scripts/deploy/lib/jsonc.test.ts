import { describe, expect, it } from 'vitest';
import { asObject, JsoncError, parseJsonc } from './jsonc.ts';

describe('parseJsonc', () => {
  it('reads JSON with comments, trailing commas and a BOM', () => {
    const text =
      '﻿// head\n{ /* a */ "a": [1, 2,], "b": { "c": "x // not a comment" , }, // tail\n}';
    expect(parseJsonc(text)).toEqual({ a: [1, 2], b: { c: 'x // not a comment' } });
  });

  it('reads every JSON value kind', () => {
    expect(parseJsonc('[true, false, null, -1.5e2, "\\"q\\"", {}]')).toEqual([
      true,
      false,
      null,
      -150,
      '"q"',
      {},
    ]);
  });

  it.each([
    ['a duplicate key', '{ "a": 1, "a": 2 }', 'duplicate key "a"'],
    [
      'a nested duplicate key',
      '{ "env": { "s": { "x": true, "x": false } } }',
      'duplicate key "x"',
    ],
    ['an unterminated comment', '{ /* }', 'unterminated comment'],
    ['an unterminated string', '{ "a": "b }', 'unterminated string'],
    ['a bare word', '{ a: 1 }', 'expected a key'],
    ['a missing colon', '{ "a" 1 }', 'expected ":"'],
    ['a missing comma', '{ "a": 1 "b": 2 }', 'expected "," or "}"'],
    ['a missing array comma', '[1 2]', 'expected "," or "]"'],
    ['a leading comma', '[, 1]', 'unexpected input'],
    ['single quotes', '{ "a": \'b\' }', 'unexpected input'],
    ['trailing input', '{} {}', 'trailing input'],
    ['a bad escape', '{ "a": "\\x" }', 'invalid string'],
  ])('refuses %s', (_label, text, message) => {
    expect(() => parseJsonc(text)).toThrow(JsoncError);
    expect(() => parseJsonc(text)).toThrow(message);
  });

  it('ends a line comment at a lone CR, as wrangler does', () => {
    expect(parseJsonc('{"workers_dev": false, // x\r"other": true\n}')).toEqual({
      workers_dev: false,
      other: true,
    });
    expect(() => parseJsonc('{"workers_dev": false, // x\r"workers_dev": true\n}')).toThrow(
      'duplicate key',
    );
    expect(() => parseJsonc('{ "a": "b\rc" }')).toThrow('unterminated string');
  });

  it('reports the line of a problem', () => {
    expect(() => parseJsonc('{\n"a": 1,\n"a": 2\n}')).toThrow('at line 3');
  });
});

describe('asObject', () => {
  it('accepts only plain objects', () => {
    expect(asObject({ a: 1 })).toEqual({ a: 1 });
    expect(asObject([1])).toBeUndefined();
    expect(asObject(null)).toBeUndefined();
    expect(asObject(undefined)).toBeUndefined();
    expect(asObject('x')).toBeUndefined();
  });
});
