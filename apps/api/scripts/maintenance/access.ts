// Usage: node scripts/maintenance/access.ts <save|reapply> --file <file outside the repository> [--persist-to <folder> | --remote <staging|production>]
// The account holder's commands around a restore (T2.0b, D-131): `save` copies the audit log's entries about
// access before it, and `reapply` takes away again what the restore gave back. Runbook:
// docs/operations/restore.md.
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface, type Interface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { AccessListError, parseSaved, savedText } from '../lib/access-list.ts';
import { reapplyCommand, saveCommand } from '../lib/access-requests.ts';
import { PromptError, readHidden } from '../lib/hidden-prompt.ts';
import { RemoteError } from '../lib/maintenance-db.ts';
import { openOperator, operatorArgs } from '../lib/operator.ts';

const REPOSITORY = realpathSync(fileURLToPath(new URL('../../../..', import.meta.url)));
const USAGE =
  'Usage: access:save or access:reapply --file <file> [--persist-to <folder> | --remote <staging|production>], and nothing else.';

/** The file as the command was typed, never inside the repository: it is public. */
function outside(file: string): string {
  // pnpm changes the folder; INIT_CWD is where the command was typed.
  const typed = resolve(process.env['INIT_CWD'] ?? process.cwd(), file);
  let folder: string;
  try {
    folder = realpathSync(dirname(typed));
  } catch {
    throw new AccessListError('The folder of --file does not exist.');
  }
  const from = relative(REPOSITORY, folder);
  if (!isAbsolute(from) && from !== '..' && !from.startsWith(`..${sep}`)) {
    throw new AccessListError('Choose a file outside the repository.');
  }
  return join(folder, basename(typed));
}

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
  const [name, flag, typed = '', ...rest] = process.argv.slice(2);
  if ((name !== 'save' && name !== 'reapply') || flag !== '--file' || typed === '') {
    // A stray argument could be a pasted secret: never echoed.
    throw new RemoteError(USAGE);
  }
  const file = outside(typed);
  // Everything that can be refused without a secret is refused before one is typed.
  const exists = statSync(file, { throwIfNoEntry: false }) !== undefined;
  if (name === 'save' && exists) {
    throw new AccessListError('The file exists already. Choose a new name.');
  }
  if (name === 'reapply' && !exists) throw new AccessListError('The file does not exist.');
  const saved = name === 'reapply' ? parseSaved(readFileSync(file, 'utf8')) : null;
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
  const deps = { operator, say, ask };
  const result =
    saved === null
      ? await saveCommand(deps, (copy) =>
          writeFileSync(file, savedText(copy), { flag: 'wx', mode: 0o600 }),
        )
      : await reapplyCommand(deps, saved);
  if (result !== 'ok') process.exitCode = 1;
} catch (error) {
  process.exitCode = 1;
  const safe =
    error instanceof RemoteError ||
    error instanceof AccessListError ||
    error instanceof PromptError;
  process.stderr.write(`${safe ? error.message : 'The command failed.'}\n`);
} finally {
  terminal?.close();
}
