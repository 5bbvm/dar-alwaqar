import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  consoleSink,
  createLogger,
  type LogEvent,
  pickEventFields,
  stackFrames,
} from './logger.ts';

const event: LogEvent = { event: 'request_failed', errorName: 'TypeError', frames: ['at x'] };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createLogger', () => {
  it('writes one JSON line with the level, the trace and the event', () => {
    const lines: string[] = [];
    const trace = {
      requestId: 'a'.repeat(32),
      correlationId: 'b'.repeat(32),
      causationId: null,
      origin: 'http' as const,
    };
    createLogger({ minLevel: 'debug', trace, sink: (_l, line) => lines.push(line) }).warn(event);
    expect(JSON.parse(lines[0] ?? '')).toEqual({ level: 'warn', ...trace, ...event });
  });

  it('drops events below the minimum level', () => {
    const levels: string[] = [];
    const logger = createLogger({ minLevel: 'info', sink: (level) => levels.push(level) });
    logger.debug(event);
    logger.info(event);
    logger.warn(event);
    logger.error(event);
    expect(levels).toEqual(['info', 'warn', 'error']);
  });

  it('keeps only allowlisted fields, even when an object carries more', () => {
    const smuggled = { ...event, password: 'hunter2', body: { name: 'x' } } as LogEvent;
    expect(pickEventFields(smuggled)).toEqual(event);
  });

  it.each([
    [{ event: 'auth.login_succeeded', personId: 'p1' }, ['event', 'personId']],
    [{ event: 'auth.login_failed', reason: 'bad_password' }, ['event', 'reason']],
    [{ event: 'auth.failure_pattern', personId: 'p1' }, ['event', 'personId']],
    [
      { event: 'auth.session_rotated', personId: 'p1', cause: 'reauth' },
      ['event', 'personId', 'cause'],
    ],
    [{ event: 'auth.logged_out', personId: null }, ['event', 'personId']],
    [
      { event: 'person.erased', personId: 'p1', mode: 'anonymise', statements: 7 },
      ['event', 'personId', 'mode', 'statements'],
    ],
  ] as const)(
    'keeps only the fields of %j, never a code, password, token or name',
    (base, keys) => {
      const smuggled = {
        ...base,
        loginCode: '12345678',
        password: 'x',
        token: 't',
        codeHmac: 'h',
        fullName: 'Synthetic Person',
      } as unknown as LogEvent;
      expect(Object.keys(pickEventFields(smuggled)).sort()).toEqual([...keys].sort());
    },
  );
});

describe('consoleSink', () => {
  it('routes levels to the matching console methods', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    consoleSink('info', 'i');
    consoleSink('debug', 'd');
    consoleSink('warn', 'w');
    consoleSink('error', 'e');
    expect(log.mock.calls).toEqual([['i'], ['d']]);
    expect(warn.mock.calls).toEqual([['w']]);
    expect(error.mock.calls).toEqual([['e']]);
  });

  it('is the default sink', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    createLogger({ minLevel: 'info' }).info(event);
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('stackFrames', () => {
  it('returns frames without the message', () => {
    const error = new Error('secret message');
    error.stack = 'Error: secret message\n    at one (a.ts:1:1)\n    at two (b.ts:2:2)';
    expect(stackFrames(error)).toEqual(['at one (a.ts:1:1)', 'at two (b.ts:2:2)']);
  });

  it('limits the number of frames', () => {
    const error = new Error('x');
    error.stack = `Error: x\n${'    at f (a.ts:1:1)\n'.repeat(30)}`;
    expect(stackFrames(error, 5)).toHaveLength(5);
  });

  it('returns nothing for non-errors and missing stacks', () => {
    const error = new Error('x');
    delete error.stack;
    expect(stackFrames('a string')).toEqual([]);
    expect(stackFrames(error)).toEqual([]);
  });
});
