import { describe, expect, it } from 'vitest';
import { findPersonalData } from './personal-data.ts';

describe('findPersonalData', () => {
  it.each([`07${'7'}1234567`, `07${'8'}-123-4567`, `+962${'7'}91234567`, `00962 7${'9'} 123 4567`])(
    'finds the mobile number %s',
    (value) => {
      expect(findPersonalData(`x ${value} y`)).toEqual([expect.stringMatching(/^phone number/)]);
    },
  );

  it('ignores numbers that are not Jordanian mobiles', () => {
    expect(findPersonalData('version 7.0.2, id 1234567890, 0761234567')).toEqual([]);
  });

  it('finds personal emails but allows reserved and noreply addresses', () => {
    expect(findPersonalData(`a${'@'}mail.test-domain.com`)).toHaveLength(1);
    expect(
      findPersonalData(
        `b${'@'}example.org 1+u${'@'}users.noreply.github.com git${'@'}github.com noreply${'@'}anthropic.com`,
      ),
    ).toEqual([]);
  });

  it('redacts the value in the finding', () => {
    const [finding] = findPersonalData(`a${'@'}mail.test-domain.com`);
    expect(finding).toBe('email address (a@…)');
  });
});
