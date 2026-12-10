import { describe, expect, it } from 'vitest';
import { devEnv, E2E_ORIGIN, stopCommand } from './e2e-run.ts';

describe('devEnv (plan S2)', () => {
  it('serves the app on its one origin with a fresh throttle key', () => {
    expect(E2E_ORIGIN).toBe('http://localhost:8787');
    expect(devEnv('k')).toBe(
      'ENVIRONMENT=development\nAPP_ORIGIN=http://localhost:8787\nAUTH_THROTTLE_KEY=k\n',
    );
    const key = (text: string) => /AUTH_THROTTLE_KEY=(.+)/.exec(text)?.[1] ?? '';
    const first = key(devEnv());
    expect(Buffer.from(first, 'base64')).toHaveLength(32);
    expect(key(devEnv())).not.toBe(first);
  });
});

describe('stopCommand', () => {
  it('ends the whole process tree on each platform', () => {
    expect(stopCommand('win32', 42)).toEqual({
      kind: 'taskkill',
      args: ['/T', '/F', '/PID', '42'],
    });
    expect(stopCommand('linux', 42)).toEqual({ kind: 'group', pid: -42 });
  });

  it('refuses a missing process', () => {
    expect(() => stopCommand('linux', 0)).toThrow('no server process');
    expect(() => stopCommand('win32', Number.NaN)).toThrow('no server process');
  });
});
