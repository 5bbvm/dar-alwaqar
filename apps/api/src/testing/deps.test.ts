import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sql } from '../platform/db/sql.ts';
import { NO_DATABASE, NO_DB_DEPS } from './deps.ts';

describe('NO_DB_DEPS', () => {
  it('fails every database call, so a route that needs D1 cannot pass silently', async () => {
    expect(NO_DB_DEPS.db).toBe(NO_DATABASE);
    const statement = sql`SELECT 1`;
    const row = z.number();
    await expect(NO_DATABASE.all(statement, row)).rejects.toThrow('No database in this context.');
    await expect(NO_DATABASE.first(statement, row)).rejects.toThrow('No database');
    await expect(NO_DATABASE.run(statement)).rejects.toThrow('No database');
    await expect(NO_DATABASE.commit([statement])).rejects.toThrow('No database');
  });
});
