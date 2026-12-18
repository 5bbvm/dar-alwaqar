// The staging data fixes against the real schema (D-106): the synthetic member is valid and created
// once, and the three audit fixes are refused by the triggers with the text the runbook asks for.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from '../../src/modules/audit/model/actions.ts';
import { isBlocklistData } from './migrations.ts';

const api = join(import.meta.dirname, '..', '..');
const fix = (name: string): string =>
  readFileSync(join(api, 'data-fixes', 'staging', name), 'utf8');

function migrated(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const name of readdirSync(join(api, 'migrations'))
    .filter((file) => file.endsWith('.sql') && !isBlocklistData(file))
    .sort()) {
    db.exec(readFileSync(join(api, 'migrations', name), 'utf8'));
  }
  return db;
}

describe('the staging data fixes', () => {
  it('create one member with no role, once, with a valid audit entry', () => {
    const db = migrated();
    db.exec(fix('0001_synthetic_member.sql'));
    db.exec(fix('0001_synthetic_member.sql'));
    const all = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();
    expect(all('people')).toHaveLength(1);
    expect(all('accounts')).toHaveLength(1);
    expect(all('account_roles')).toHaveLength(0);
    const entries = all('audit_log');
    expect(entries).toHaveLength(1);
    const details: unknown = JSON.parse(String(entries[0]?.['details']));
    expect(AUDIT_ACTIONS['account.created'].details.safeParse(details).success).toBe(true);
  });

  it.each([
    '0002_audit_update_refused.sql',
    '0003_audit_delete_refused.sql',
    '0004_audit_replace_refused.sql',
  ])('%s is refused by the trigger and changes nothing', (name) => {
    const db = migrated();
    db.exec(fix('0001_synthetic_member.sql'));
    const before = db.prepare('SELECT * FROM audit_log').all();
    expect(() => db.exec(fix(name))).toThrow('audit_log is append-only');
    expect(db.prepare('SELECT * FROM audit_log').all()).toEqual(before);
  });
});
