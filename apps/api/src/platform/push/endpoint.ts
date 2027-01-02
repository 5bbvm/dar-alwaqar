// Which addresses the server may send a push to (T3.2, D-143). The phone gives the address, and the server calls it:
// without this list anyone with an account could make the server call any address (SSRF). Checked when an address is
// stored, and again before every send.

/** The push services of Chrome and of Firefox. Apple's has several names under one domain. */
const HOSTS: ReadonlySet<string> = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
]);
const APPLE = '.push.apple.com';

export const MAX_ENDPOINT_LENGTH = 1_024;

/** The address as the server will call it; null when it may not. */
export function pushEndpoint(value: string): URL | null {
  if (value.length > MAX_ENDPOINT_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const { protocol, port, username, password, hash, hostname, href } = url;
  if (protocol !== 'https:' || port !== '' || username !== '' || password !== '' || hash !== '') {
    return null;
  }
  if (!HOSTS.has(hostname) && !(hostname.endsWith(APPLE) && hostname.length > APPLE.length)) {
    return null;
  }
  // Written exactly as it is called, so that one phone is never stored under two spellings.
  return href === value ? url : null;
}
