// Reads a secret from the terminal without showing it (D-106). Used before any readline interface is
// opened on the same input, because the two would compete for the keys.

/** The parts of a terminal input this needs; `process.stdin` fits. */
export interface TerminalInput {
  readonly isTTY?: boolean;
  setRawMode(mode: boolean): unknown;
  setEncoding(encoding: 'utf8'): unknown;
  resume(): unknown;
  pause(): unknown;
  on(event: 'data', listener: (chunk: string) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  off(event: 'data', listener: (chunk: string) => void): unknown;
  off(event: 'end', listener: () => void): unknown;
}

export class PromptError extends Error {
  override readonly name = 'PromptError';
}

const CTRL_C = '\u0003';
const CTRL_D = '\u0004';

/** The typed or pasted line, trimmed. Nothing is echoed, not even its length. */
export function readHidden(
  question: string,
  input: TerminalInput,
  output: { write(text: string): unknown },
): Promise<string> {
  if (input.isTTY !== true) {
    return Promise.reject(new PromptError('Type secrets in a terminal; they cannot be piped in.'));
  }
  return new Promise((resolve, reject) => {
    let typed = '';
    const finish = (settle: () => void): void => {
      input.off('data', onData);
      input.off('end', onEnd);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      settle();
    };
    const cancel = (): void => finish(() => reject(new PromptError('Cancelled.')));
    const onEnd = cancel;
    const onData = (chunk: string): void => {
      for (const [index, char] of [...chunk].entries()) {
        if (char === CTRL_C || char === CTRL_D) {
          cancel();
          return;
        }
        if (char === '\r' || char === '\n') {
          // Only the rest of this line ending may follow: a second line is a wrong paste.
          if ([...chunk].slice(index).join('').trim() !== '') {
            finish(() => reject(new PromptError('Paste one value at a time.')));
            return;
          }
          finish(() => resolve(typed.trim()));
          return;
        }
        if (char === '\u007f' || char === '\b') typed = typed.slice(0, -1);
        else typed += char;
      }
    };
    output.write(question);
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.on('data', onData);
    input.on('end', onEnd);
    input.resume();
  });
}
