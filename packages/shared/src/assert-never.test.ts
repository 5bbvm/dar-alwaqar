import { describe, expect, it } from 'vitest';
import { assertNever } from './index.ts';

describe('assertNever', () => {
  it('throws with the default message and the offending value', () => {
    expect(() => assertNever('surprise' as never)).toThrow('Unexpected value: surprise');
  });

  it('throws with a custom message', () => {
    expect(() => assertNever(42 as never, 'Unknown role')).toThrow('Unknown role: 42');
  });
});
