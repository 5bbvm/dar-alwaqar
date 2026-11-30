import { describe, expect, it } from 'vitest';
import { API_BASE_PATH } from './index.ts';

describe('API placeholder', () => {
  it('serves the API under /api on the single origin', () => {
    expect(API_BASE_PATH).toBe('/api');
  });
});
