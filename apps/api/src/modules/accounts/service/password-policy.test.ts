import { describe, expect, it } from 'vitest';
import {
  checkPassword,
  containsContext,
  hasDigitRun,
  nameParts,
  type PolicyContext,
} from './password-policy.ts';

const CONTEXT: PolicyContext = { loginCode: '48271936', fullName: 'Amal Hakim-Rahman' };
const never = async (): Promise<boolean> => false;

describe('checkPassword (D-074)', () => {
  it('accepts a plain password of eight or more code points, with no composition rules', async () => {
    expect(await checkPassword('lowercase only words', CONTEXT, never)).toEqual([]);
    expect(await checkPassword('أحب القرآن الكريم كثيرا', CONTEXT, never)).toEqual([]);
  });

  it('counts code points, not UTF-16 units: eight emoji pass, seven fail', async () => {
    expect(await checkPassword('🌙'.repeat(8), CONTEXT, never)).toEqual([]);
    expect(await checkPassword('🌙'.repeat(7), CONTEXT, never)).toEqual(['too_short']);
  });

  it('refuses fewer than 8 and more than 128 code points, exactly at the edges', async () => {
    expect(await checkPassword('abcdefg', CONTEXT, never)).toEqual(['too_short']);
    expect(await checkPassword('abcdefgh', CONTEXT, never)).toEqual([]);
    expect(await checkPassword('ab'.repeat(64), CONTEXT, never)).toEqual([]);
    expect(await checkPassword(`${'ab'.repeat(64)}c`, CONTEXT, never)).toEqual(['too_long']);
  });

  it('refuses a password on the breached list, looked up by its blocklist key', async () => {
    const seen: string[] = [];
    const issues = await checkPassword('Sunny Morning', CONTEXT, async (key) => {
      seen.push(key);
      return true;
    });
    expect(issues).toEqual(['common']);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/^[0-9a-f]{16}$/);
  });

  it('does not query the list for a password of the wrong length', async () => {
    let queried = false;
    await checkPassword('short', CONTEXT, async () => {
      queried = true;
      return true;
    });
    expect(queried).toBe(false);
  });

  it('reports every issue it finds, in a fixed order', async () => {
    const issues = await checkPassword('amal0000', CONTEXT, async () => true);
    expect(issues).toEqual(['common', 'contains_context']);
  });
});

describe('contains_context', () => {
  it.each([
    ['the login code', 'xx48271936xx'],
    ['the login code in Arabic-Indic digits', 'xx٤٨٢٧١٩٣٦xx'],
    ['a name part, in any case', 'my AMAL password'],
    ['the other name part', 'hakim rules'],
    ['the center name', 'I love Dar AlWaqar!'],
    ['the center name in Arabic, with or without the space', 'دارالوقار الجميل'],
    ['the center name spelled with a hyphen', 'DAR-AL-WAQAR rocks'],
    ['six identical digits', 'abc111111xyz'],
    ['six ascending digits', 'abc345678xyz'],
    ['six descending digits', 'abc987654xyz'],
    ['six ascending Arabic-Indic digits', 'abc١٢٣٤٥٦xyz'],
  ])('refuses a password containing %s', (_label, password) => {
    expect(containsContext(password, CONTEXT)).toBe(true);
  });

  it.each([
    ['five identical digits', 'abc11111xyz'],
    ['a run broken in the middle', 'abc123457xyz'],
    ['digits split by a letter', 'abc123x456xyz'],
    ['a name part shorter than three letters', 'zz'],
    ['an unrelated sentence', 'blue kettle on the stove'],
  ])('accepts %s', (_label, password) => {
    expect(containsContext(password, { ...CONTEXT, fullName: 'Al Bo' })).toBe(false);
  });

  it('ignores the name when it is erased', () => {
    expect(containsContext('amal and hakim', { loginCode: '11223344', fullName: null })).toBe(
      false,
    );
  });
});

describe('helpers', () => {
  it('splits a name into lower-case parts of three or more letters', () => {
    expect(nameParts('Amal Al-Hakim')).toEqual(['amal', 'hakim']);
    expect(nameParts('عبد الله')).toEqual(['عبد', 'الله']);
    expect(nameParts(null)).toEqual([]);
  });

  it('detects runs only of six or more', () => {
    expect(hasDigitRun('12345')).toBe(false);
    expect(hasDigitRun('123456')).toBe(true);
    expect(hasDigitRun('a000000b')).toBe(true);
    expect(hasDigitRun('no digits')).toBe(false);
  });
});
