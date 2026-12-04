import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NO_DB_DEPS } from '../../testing/deps.ts';
import { sql } from './sql.ts';
import { UNAVAILABLE_DATABASE } from './unavailable.ts';

describe('UNAVAILABLE_DATABASE', () => {
  it('fails every call, so a route that needs D1 cannot pass silently', async () => {
    expect(NO_DB_DEPS.db).toBe(UNAVAILABLE_DATABASE);
    const statement = sql`SELECT 1`;
    const row = z.number();
    await expect(UNAVAILABLE_DATABASE.all(statement, row)).rejects.toThrow(
      'No database in this context.',
    );
    await expect(UNAVAILABLE_DATABASE.first(statement, row)).rejects.toThrow('No database');
    await expect(UNAVAILABLE_DATABASE.run(statement)).rejects.toThrow('No database');
    await expect(UNAVAILABLE_DATABASE.commit([statement])).rejects.toThrow('No database');
  });
});
