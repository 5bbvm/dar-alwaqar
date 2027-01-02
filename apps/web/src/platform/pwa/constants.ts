// The names the page and the service worker share (D-100). This is the one file the service
// worker may import, so it imports nothing and holds only constants.

/** The service worker's script, at a stable address so the browser can check it for updates. */
export const SW_URL = '/sw.js';

/** Every cache this app makes starts with this, so a new version can remove the old ones. */
export const CACHE_PREFIX = 'dar-';
/** The app shell (`/` and the entry's files), one cache per version. */
export const SHELL_CACHE_PREFIX = `${CACHE_PREFIX}shell-`;
/** Hashed files cached on first use (the role chunks), one cache per version (V8). */
export const RUNTIME_CACHE_PREFIX = `${CACHE_PREFIX}runtime-`;

/** The message that lets a waiting version take over (sent only when the page asks). */
export const SKIP_WAITING = 'dar-skip-waiting';

/** The bell's page, which a push opens when the app is closed. */
export const INBOX_PATH = '/inbox';
