// CI commit-message checks (D-049, D-053), reading the event payload from GITHUB_EVENT_PATH.
//   pr     validates the pull request title and body, the future squash commit message
//   push   validates every commit a push to main added (detects a message rewritten at merge)
//   range  prints the pull request's <base>..<head>, for CHECK_AUTHORS_RANGE
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  parseCommitMessages,
  pullRequestMessage,
  pullRequestRange,
  pushedRevisions,
} from './lib/ci-event.ts';
import { validateCommitMessage, withoutDependabotSignOff } from './lib/commit-msg.ts';

const mode = process.argv[2];
const eventPath = process.env['GITHUB_EVENT_PATH'];
if ((mode !== 'pr' && mode !== 'push' && mode !== 'range') || !eventPath) {
  process.stderr.write(
    'Usage: GITHUB_EVENT_PATH=<file> node scripts/check-ci-messages.ts pr|push|range\n',
  );
  process.exit(1);
}
const event: unknown = JSON.parse(readFileSync(eventPath, 'utf8'));

function report(label: string, errors: readonly string[]): boolean {
  if (errors.length === 0) return true;
  process.stderr.write(`${label}:\n${errors.map((error) => `  - ${error}`).join('\n')}\n`);
  return false;
}

if (mode === 'range') {
  const range = pullRequestRange(event);
  if (range === undefined) {
    process.stderr.write('The event has no valid pull request base and head SHAs.\n');
    process.exit(1);
  }
  process.stdout.write(`${range}\n`);
} else if (mode === 'pr') {
  const message = pullRequestMessage(event);
  if (message === undefined) {
    process.stderr.write('The event has no pull request title.\n');
    process.exit(1);
  }
  const ok = report(
    'The pull request title and body become the squash commit message and are rejected',
    validateCommitMessage(message),
  );
  if (ok) process.stdout.write('Pull request message: OK\n');
  else process.exitCode = 1;
} else {
  const revisions = pushedRevisions(event);
  if (revisions === undefined) {
    process.stderr.write('The event has no valid before and after SHAs.\n');
    process.exit(1);
  }
  const log = execFileSync('git', ['log', '--format=%H%x00%B%x00', ...revisions], {
    encoding: 'utf8',
  });
  const commits = parseCommitMessages(log);
  let ok = true;
  for (const commit of commits) {
    ok =
      report(
        `Commit ${commit.sha} message rejected`,
        validateCommitMessage(withoutDependabotSignOff(commit.message)),
      ) && ok;
  }
  if (ok) process.stdout.write(`Pushed commit messages: OK (${commits.length} commits)\n`);
  else process.exitCode = 1;
}
