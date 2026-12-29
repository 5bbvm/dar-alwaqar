// The center's phone and link as an admin types them (T1.1), checked before they are sent, because the API
// does not say which of the two it refused. Its own rule (settings/model.ts) stays the one that counts.

/** Marks nobody sees, which come along with a copied number or link. */
const withoutMarks = (typed: string): string => typed.replace(/\p{Cf}/gu, '').trim();

/** Arabic and Persian digits as 0-9: each set starts at its own zero. */
const westernDigits = (text: string): string =>
  text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));

/** The number in its international form, null for none, or undefined when it is not one. */
export function checkPhone(typed: string): string | null | undefined {
  const text = westernDigits(withoutMarks(typed).normalize('NFKC'));
  if (text === '') return null;
  // A bracketed zero is dialled inside the country only: refused, not guessed at.
  if (/\(\s*0\s*\)/.test(text)) return undefined;
  const phone = text.replace(/[\s()\p{Pd}]/gu, '').replace(/^00/, '+');
  return /^\+[1-9][0-9]{7,14}$/.test(phone) ? phone : undefined;
}

const LINK_MAX_LENGTH = 200;

/** Not `URL.canParse`, which older phones lack. */
function parsed(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}

/** The link as it will be stored, null for none, or undefined when it is not a plain https address. */
export function checkLink(typed: string): string | null | undefined {
  const text = withoutMarks(typed);
  if (text === '') return null;
  const url = parsed(text);
  if (url === undefined) return undefined;
  const plain = url.protocol === 'https:' && url.username === '' && url.password === '';
  const namedHost = /\.[a-z][a-z0-9-]*$/.test(url.hostname);
  return plain && namedHost && url.href.length <= LINK_MAX_LENGTH ? url.href : undefined;
}
