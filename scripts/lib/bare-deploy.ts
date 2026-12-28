// The judge of scripts/verify-bare-deploy.ts (D-093, D-115): what wrangler said to a deploy without
// `--env`, and what it asked of the API before it stopped.

/** The top-level name of wrangler.jsonc, which no environment uses (D-093). */
export const TOP_LEVEL_WORKER = 'dar-alwaqar-api';

const WORKERS = '/accounts/<account>/workers';

/**
 * Every request wrangler makes before it refuses, in order. The last one opens an asset upload
 * session, a write under the top-level name; none uploads code, a version or a file.
 */
export const EXPECTED_REQUESTS: readonly string[] = [
  `GET ${WORKERS}/services/${TOP_LEVEL_WORKER}`,
  `GET ${WORKERS}/scripts/${TOP_LEVEL_WORKER}/deployments`,
  `POST ${WORKERS}/scripts/${TOP_LEVEL_WORKER}/assets-upload-session`,
];

/** One request as this check names it: the method and the path, without the account or the query. */
export function requestLine(method: string, url: string, account: string): string {
  return `${method} ${(url.split('?')[0] ?? '').replaceAll(account, '<account>')}`;
}

/** The answer of the stub to one request: an absent Worker, or an upload session with no file due. */
export function stubAnswer(line: string): { readonly status: number; readonly body: string } {
  if (line === EXPECTED_REQUESTS[2]) {
    return {
      status: 200,
      body: JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: { jwt: 'stub', buckets: [] },
      }),
    };
  }
  return {
    status: 404,
    body: JSON.stringify({
      success: false,
      errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }],
      messages: [],
      result: null,
    }),
  };
}

/** Why the bare deploy was not refused the expected way; empty when it was. */
export function bareDeployProblems(
  output: string,
  exitCode: number | null,
  requests: readonly string[],
): string[] {
  const problems: string[] = [];
  if (exitCode === null || exitCode === 0) problems.push(`exit code ${exitCode}, not a failure`);
  for (const text of [
    'The following required secrets have not been set',
    'This Worker does not exist yet',
  ]) {
    if (!output.includes(text)) problems.push(`wrangler did not say "${text}"`);
  }
  if (requests.join('\n') !== EXPECTED_REQUESTS.join('\n')) {
    problems.push(
      `wrangler made other requests than the recorded ones: ${requests.join(', ') || 'none'}`,
    );
  }
  return problems;
}
