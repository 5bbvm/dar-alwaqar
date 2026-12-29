// The center's phone and link as typed (T1.1): what is understood, and what is refused, never guessed at.
import { describe, expect, it } from 'vitest';
import { checkLink, checkPhone } from './contact.ts';

const STORED = '+96265550100';

describe('the phone', () => {
  it.each([
    '+962 6 555 0100',
    '00962-6-555-0100',
    ' (+962) 6 555 0100 ',
    '+٩٦٢ ٦ ٥٥٥ ٠١٠٠',
    '٠٠٩٦٢٦٥٥٥٠١٠٠',
    '+۹۶۲۶۵۵۵۰۱۰۰',
    '\u202a+962 6 555 0100\u202c',
    '+962\u20116\u2011555\u20110100',
  ])('understands %j', (typed) => expect(checkPhone(typed)).toBe(STORED));

  it.each(['', '   ', '\u200f'])('takes %j as none', (typed) =>
    expect(checkPhone(typed)).toBeNull(),
  );

  it.each([
    '06 555 0100',
    '+962 (0) 6 555 0100',
    '+962',
    '+0962655501',
    '+962 6 555 0100 ext 2',
    'x',
  ])('refuses %j', (typed) => expect(checkPhone(typed)).toBeUndefined());
});

describe('the link', () => {
  it('is kept as the browser writes it, without invisible marks', () => {
    expect(checkLink(' https://Example.com/group\u200f ')).toBe('https://example.com/group');
    expect(checkLink('https://example.com')).toBe('https://example.com/');
    expect(checkLink(' ')).toBeNull();
  });

  it('is understood on a phone too old for `URL.canParse`', () => {
    const { canParse } = URL;
    Reflect.deleteProperty(URL, 'canParse');
    try {
      expect(checkLink('https://example.com/group')).toBe('https://example.com/group');
      expect(checkLink('group')).toBeUndefined();
    } finally {
      URL.canParse = canParse;
    }
  });

  it.each([
    'example.com/group',
    'http://example.com/group',
    'javascript:alert(1)',
    'https://name@example.com/',
    'https://192.0.2.1/',
    'https://localhost/',
    `https://example.com/${'a'.repeat(200)}`,
  ])('refuses %j', (typed) => expect(checkLink(typed)).toBeUndefined());
});
