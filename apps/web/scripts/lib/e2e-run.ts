// The end-to-end run's fixed facts and small decisions (T0.7 plan P4.2, S2), kept pure so they are
// tested; scripts/e2e.ts does the process work.
import { randomBytes } from 'node:crypto';

export const E2E_PORT = 8787;
/** The one origin the app is served from, as the Worker's APP_ORIGIN says (D-080). */
export const E2E_ORIGIN = `http://localhost:${E2E_PORT}`;
/** Where the runner probes the server: the IPv4 loopback wrangler binds to. */
export const E2E_PROBE = `http://127.0.0.1:${E2E_PORT}/`;
/** The variable that tells the tests where this run's private folder is. */
export const STATE_VARIABLE = 'DAR_E2E_STATE';
export const CREDENTIALS_FILE = 'credentials.json';
/** wrangler dev's output, in the run's folder (read by e2e/support/server.ts). */
export const SERVER_LOG_FILE = 'server.log';

/** The Worker's secrets for one run: 32 random bytes each, base64, never shared between keys. */
export interface RunSecrets {
  readonly throttleKey: string;
  readonly totpKey: string;
  readonly recoveryKey: string;
  readonly notesKey: string;
  readonly pushKey: string;
}

const newKey = (): string => randomBytes(32).toString('base64');

export function newRunSecrets(): RunSecrets {
  return {
    throttleKey: newKey(),
    totpKey: newKey(),
    recoveryKey: newKey(),
    notesKey: newKey(),
    pushKey: randomBytes(32).toString('base64url'),
  };
}

/** The values the server's output must never contain. */
export const secretValues = (secrets: RunSecrets): string[] => [
  secrets.throttleKey,
  secrets.totpKey,
  secrets.recoveryKey,
  secrets.notesKey,
  secrets.pushKey,
];

/**
 * The Worker's local settings for this run, with keys made for it alone (D-058). The keyrings
 * (T0.5b, design §3.6; T2.4) hold one current key each.
 */
export function devEnv(secrets: RunSecrets = newRunSecrets()): string {
  return [
    'ENVIRONMENT=development',
    `APP_ORIGIN=${E2E_ORIGIN}`,
    `AUTH_THROTTLE_KEY=${secrets.throttleKey}`,
    `MFA_TOTP_KEYS=t1:${secrets.totpKey}`,
    `MFA_RECOVERY_KEYS=r1:${secrets.recoveryKey}`,
    `NOTES_KEYS=n1:${secrets.notesKey}`,
    `VAPID_PRIVATE_KEY=${secrets.pushKey}`,
    '',
  ].join('\n');
}

/** How to stop the server and everything it started: Windows has no process groups. */
export function stopCommand(
  platform: NodeJS.Platform,
  pid: number,
):
  | { readonly kind: 'taskkill'; readonly args: string[] }
  | { readonly kind: 'group'; readonly pid: number } {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new RangeError('no server process to stop');
  return platform === 'win32'
    ? { kind: 'taskkill', args: ['/T', '/F', '/PID', String(pid)] }
    : { kind: 'group', pid: -pid };
}

/**
 * The environment a local wrangler run gets: the caller's, without any Cloudflare account,
 * token or environment setting (wrangler reads CLOUDFLARE_ENV like --env), so a shell set up for a
 * deploy cannot point the end-to-end run at a real account's configuration.
 */
export function localEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !/^(CLOUDFLARE_|CF_)/i.test(name)),
  );
}

/**
 * How many of the run's secrets (the throttle key and the synthetic passwords) appear in the
 * server's output. Only the count is reported, never the value.
 */
export function leakedSecrets(log: string, secrets: readonly string[]): number {
  return secrets.filter((secret) => secret.length >= 6 && log.includes(secret)).length;
}

/**
 * The passwords in the run's credentials file. Login codes are identifiers, not secrets, and eight
 * digits can turn up by chance inside a request ID.
 */
export function credentialSecrets(credentials: string): string[] {
  const parsed = JSON.parse(credentials) as Record<string, { password: string }>;
  return Object.values(parsed).map(({ password }) => password);
}

/** The jobs Worker's own port, used only while it writes the run's one backup (D-108). */
export const E2E_JOBS_PORT = E2E_PORT + 1;
/** Its nightly schedule, started by hand through wrangler dev's local-only address. */
export const E2E_EXPORT_TRIGGER = `http://127.0.0.1:${E2E_JOBS_PORT}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('0 0 * * *')}`;
/** A public key whose private half was never kept: the tests only check that the file arrives whole. */
export const E2E_BACKUP_RECIPIENT =
  'age1qzq4hla2x5z9n2j93glhc5e0wzuwtzwzpesd0lu3zu3qycvtws9qy6rgwu';
