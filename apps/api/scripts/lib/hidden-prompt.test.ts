import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { readHidden } from './hidden-prompt.ts';

class Terminal extends EventEmitter {
  raw = false;
  paused = true;
  readonly isTTY: boolean;
  constructor(isTTY = true) {
    super();
    this.isTTY = isTTY;
  }
  setRawMode(mode: boolean): void {
    this.raw = mode;
  }
  setEncoding(): void {}
  resume(): void {
    this.paused = false;
  }
  pause(): void {
    this.paused = true;
  }
}

function start(input = new Terminal()) {
  let shown = '';
  const answer = readHidden('Token: ', input, {
    write: (text: string) => {
      shown += text;
    },
  });
  return { input, answer, shown: () => shown };
}

describe('readHidden', () => {
  it.each([
    ['typed keys', ['a', 'b', 'c', '\r']],
    ['a paste with its line ending', ['abc\r\n']],
    ['a correction', ['abx', '\u007f', 'c', '\n']],
    ['surrounding spaces', [' abc ', '\r']],
  ])('returns %s and shows nothing of them', async (_case, chunks) => {
    const { input, answer, shown } = start();
    expect(input.raw).toBe(true);
    for (const chunk of chunks) input.emit('data', chunk);
    await expect(answer).resolves.toBe('abc');
    expect(shown()).toBe('Token: \n');
    expect([input.raw, input.paused, input.listenerCount('data')]).toEqual([false, true, 0]);
  });

  it.each(['\u0003', '\u0004'])('restores the terminal when cancelled', async (key) => {
    const { input, answer, shown } = start();
    input.emit('data', 'secret');
    input.emit('data', key);
    await expect(answer).rejects.toThrow('Cancelled');
    expect(input.raw).toBe(false);
    expect(shown()).not.toContain('secret');
  });

  it('treats a closed input as cancelled', async () => {
    const { input, answer } = start();
    input.emit('end');
    await expect(answer).rejects.toThrow('Cancelled');
  });

  it('refuses a paste of two lines, and input that is not a terminal', async () => {
    const { input, answer } = start();
    input.emit('data', 'one\ntwo\n');
    await expect(answer).rejects.toThrow('one value at a time');
    await expect(start(new Terminal(false)).answer).rejects.toThrow('cannot be piped');
  });
});
