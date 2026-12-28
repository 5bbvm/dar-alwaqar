// One set of rules for every string catalogue (D-117): the shared one and each lazy part's own.
import { describe, expect, it } from 'vitest';
import { strings } from '../platform/i18n/strings.ts';
import { mfaStrings } from '../roles/admin/sign-in/strings.ts';
import { adminStrings } from '../roles/admin/strings.ts';

/** Every text of a catalogue; a function is called with a value that is neither Latin nor Eastern. */
const leaves = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return [String(value(...Array(value.length).fill(7)))];
  return Object.values(value as object).flatMap(leaves);
};

// Browsers, authenticator apps and «QR», named as their users see them.
const PRODUCT_NAMES = /\b(Safari|Chrome|Edge|Google Authenticator|Microsoft Authenticator|QR)\b/g;

describe.each([
  ['shared', strings],
  ['admin', adminStrings],
  ['admin sign-in', mfaStrings],
])('the %s catalogue', (_name, catalogue) => {
  it('holds Western digits only, and no Latin text but product names (design V10, T0.7b 4.3)', () => {
    const texts = leaves(catalogue);
    expect(texts.length).toBeGreaterThan(20);
    for (const text of texts) {
      expect(text).toMatch(/[\u0600-\u06ff]/);
      expect(text).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
      expect(text.replace(PRODUCT_NAMES, '')).not.toMatch(/[A-Za-z]/);
    }
  });
});
