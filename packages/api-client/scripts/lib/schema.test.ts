import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSchema, SCHEMA_HEADER } from './schema.ts';

const contract = readFileSync(
  new URL('../../../../apps/api/openapi.json', import.meta.url),
  'utf8',
);

describe('buildSchema', () => {
  it('generates the paths and components types with the header', async () => {
    const schema = await buildSchema(contract);
    expect(schema.startsWith(SCHEMA_HEADER)).toBe(true);
    expect(schema).toContain('"/api/health"');
    expect(schema).toContain('Problem');
  });

  it('is deterministic', async () => {
    expect(await buildSchema(contract)).toBe(await buildSchema(contract));
  });
});
