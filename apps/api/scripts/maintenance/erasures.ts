// Usage: node scripts/maintenance/erasures.ts <person|reconcile|status> [--persist-to <folder> | --remote <staging|production>]
// The account holder's erasure commands (D-107): erase one person, repeat the ledger's erasures after a
// restore, or read a request's result. They store a request that the Worker carries out. Nobody is
// ever named on the command line. Runbook: docs/operations/erasure.md.
import { createInterface, type Interface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import {
  type CommandDeps,
  type CommandResult,
  erasePersonCommand,
  reconcileCommand,
  statusCommand,
} from '../lib/erasure-requests.ts';
import { readHidden } from '../lib/hidden-prompt.ts';
import { openOperator, operatorArgs } from '../lib/operator.ts';

const COMMANDS: Readonly<Record<string, (deps: CommandDeps) => Promise<CommandResult>>> = {
  person: erasePersonCommand,
  reconcile: reconcileCommand,
  status: statusCommand,
};

/** Opened for one question at a time: an open prompt would take Ctrl+C from the waiting part. */
let terminal: Interface | undefined;
const ask = async (question: string): Promise<string> => {
  terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
};

try {
  const [name = '', ...rest] = process.argv.slice(2);
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (command === undefined) throw new Error('Usage: erasures.ts <person|reconcile|status>');
  const { persistTo, remote } = operatorArgs(rest);
  const operator = await openOperator({
    local: { cwd: process.cwd(), persistTo },
    remote,
    config: fileURLToPath(new URL('../../wrangler.jsonc', import.meta.url)),
    migrations: fileURLToPath(new URL('../../migrations', import.meta.url)),
    env: process.env,
    askHidden: (question) => readHidden(question, process.stdin, process.stdout),
    ask,
  });
  const say = (text: string): void => {
    process.stdout.write(text);
  };
  if ((await command({ operator, say, ask })) !== 'ok') process.exitCode = 1;
} catch (error) {
  process.exitCode = 1;
  process.stderr.write(`${error instanceof Error ? error.message : 'The command failed.'}\n`);
} finally {
  terminal?.close();
}
