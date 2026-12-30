// Usage: node scripts/maintenance/backup-import.ts --file <backup> --sha256 <recorded hex> [--persist-to <folder> | --remote <staging|production>]
// Restores a nightly backup (D-028, D-108, D-110, D-130) into a database at exactly the backup's migrations
// that holds no row the backup does not. Asks for the environment's age private key with hidden input
// and decrypts in memory: no decrypted copy is written to disk (maintainer's answer E), and the key is
// asked for before any database secret, then dropped. The SHA-256 (of the file in
// format 1, of the manifest in format 2) must equal the one recorded when the backup was written: anyone
// can make a valid backup with the public key. Shows the SHA-256, the time and the row counts and
// asks for a typed confirmation; then imports and compares every table row by row. Running it again
// completes an interrupted import. A production backup goes only to a remote database: the local path
// writes its statements to a temporary file. Runbook: docs/operations/restore.md.
import { createInterface, type Interface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AgeKeyError } from '../../src/platform/crypto/age.ts';
import { openBackup, readBackupFile } from '../lib/backup-file.ts';
import {
  BackupFileError,
  checkBackupFor,
  checkTarget,
  importBackup,
} from '../lib/backup-import.ts';
import { PromptError, readHidden } from '../lib/hidden-prompt.ts';
import { RemoteError } from '../lib/maintenance-db.ts';
import { openOperator, operationsLine, uninterrupted } from '../lib/operator.ts';
import { migrationNames } from '../lib/remote-d1.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

const say = (text: string): void => {
  process.stdout.write(text);
};
/** Opened at the first visible question, after the hidden prompts: the two would compete for keys. */
let terminal: Interface | undefined;
const ask = (question: string): Promise<string> => {
  terminal ??= createInterface({ input: process.stdin, output: process.stdout });
  return terminal.question(question);
};
const askHidden = (question: string): Promise<string> =>
  readHidden(question, process.stdin, process.stdout);

function args(argv: readonly string[]) {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: {
        file: { type: 'string' },
        sha256: { type: 'string' },
        'persist-to': { type: 'string' },
        remote: { type: 'string' },
      },
    });
    if (values.file === undefined || values.sha256 === undefined) throw new Error('missing');
    return {
      file: values.file,
      // Some tools print the hash in capitals, or with spaces between bytes.
      sha256: values.sha256.replaceAll(' ', '').toLowerCase(),
      persistTo: values['persist-to'],
      remote: values.remote,
    };
  } catch {
    // A stray argument could be a pasted secret: never echoed.
    throw new RemoteError(
      'Usage: --file <backup> --sha256 <recorded SHA-256> [--persist-to <folder> | --remote <staging|production>], and nothing else.',
    );
  }
}

async function run(): Promise<void> {
  const { file, sha256: recordedSha256, persistTo, remote } = args(process.argv.slice(2));
  const held = readBackupFile(file);
  const { sha256 } = held;
  // Checked before the key is asked for: a file that is not the recorded one is never decrypted.
  if (sha256 !== recordedSha256) {
    throw new RemoteError(
      "This file's SHA-256 is not the recorded one: it is another backup, or it was changed.",
    );
  }
  const checkout = migrationNames(MIGRATIONS);
  const backup = await openBackup(
    held,
    (await askHidden('Age private key of this environment (hidden): ')).trim(),
  );
  const last = backup.migrations.at(-1) ?? '';
  say(
    `Backup: SHA-256 ${sha256} (the recorded one)\n` +
      `  environment ${backup.environment}, taken ${new Date(backup.takenAt).toISOString()}, last migration ${last}\n` +
      backup.tables.map((table) => `  ${table.name}: ${table.rows.length} rows\n`).join(''),
  );
  checkBackupFor({ backup, sha256, recordedSha256, remote, checkout });
  const { db, environment } = await openOperator({
    local: { cwd: process.cwd(), persistTo },
    remote,
    config: fileURLToPath(new URL('../../wrangler.jsonc', import.meta.url)),
    migrations: MIGRATIONS,
    expectedMigrations: backup.migrations,
    env: process.env,
    askHidden,
    ask,
  });
  const { present } = await checkTarget(db, backup);
  say(
    present === 0
      ? 'The database holds none of these rows yet.\n'
      : `The database already holds ${present} of these ${backup.rowCount} rows: this completes an earlier import.\n`,
  );
  if (backup.absentTables.length > 0) {
    const names = backup.absentTables.join(' ');
    say(
      `This backup does not hold: ${names}. It was taken after a migration and before the deploy that backs these tables up. Whatever they held is not in it; an older backup or Time Travel may be the better restore point.\n`,
    );
    if ((await ask(`Type "WITHOUT ${names}" to go on without them: `)) !== `WITHOUT ${names}`) {
      say('Not confirmed; nothing was imported.\n');
      process.exitCode = 1;
      return;
    }
  }
  const typed = await ask(`Type "IMPORT ${backup.rowCount}" to import into ${environment}: `);
  if (typed !== `IMPORT ${backup.rowCount}`) {
    say('Not confirmed; nothing was imported.\n');
    process.exitCode = 1;
    return;
  }
  // Closed first: an open prompt would take Ctrl+C before `uninterrupted` sees it.
  terminal?.close();
  say('Importing. Do not close this window.\n');
  const result = await uninterrupted(() => importBackup(db, backup));
  for (const table of result.differences) {
    if (table.missing + table.different + table.extra > 0) {
      say(
        `  ${table.name}: ${table.missing} missing, ${table.different} different, ${table.extra} extra\n`,
      );
    }
  }
  if (result.confirmed) {
    say(
      'Every row of the backup is in the database, and nothing else. Continue with restore.md.\n',
    );
  } else {
    say(
      `${result.problem === undefined ? '' : `${result.problem}\n`}Not confirmed. Run the same command again to complete it.\n`,
    );
    process.exitCode = 1;
  }
  say(
    operationsLine(
      `backup-import ${last.slice(0, 4)}`,
      environment,
      sha256.slice(0, 32),
      result.confirmed ? 'confirmed' : 'uncertain',
    ),
  );
}

try {
  await run();
} catch (error) {
  process.exitCode = 1;
  // Only the command's own refusals are shown: another error's text could quote a row (wrangler's output).
  const safe =
    error instanceof RemoteError ||
    error instanceof BackupFileError ||
    error instanceof AgeKeyError ||
    error instanceof PromptError;
  process.stderr.write(
    `${safe ? error.message : 'The command failed; nothing more is shown, because the error could quote backup data.'}\n`,
  );
} finally {
  terminal?.close();
}
