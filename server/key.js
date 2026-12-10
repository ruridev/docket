// docket answers only the desktop app that started it (desktop/main.js). The app makes a new random key
// for each start and passes it in DOCKET_PORTAL_KEY; its window sends the key with every request in the
// X-Docket-Key header. A browser or another program on this PC does not have the key.
import crypto from 'node:crypto';

export const KEY_HEADER = 'x-docket-key';

/** Takes the key out of the environment, so no service started from here inherits it. '' when there is none. */
export function takeKey(env = process.env) {
  const key = String(env.DOCKET_PORTAL_KEY || '');
  delete env.DOCKET_PORTAL_KEY;
  return /^[0-9a-f]{64}$/.test(key) ? key : '';
}

/** True when the request carries the key. */
export function hasKey(req, key) {
  const given = Buffer.from(String(req.headers[KEY_HEADER] || ''));
  const want = Buffer.from(key);
  return !!key && given.length === want.length && crypto.timingSafeEqual(given, want);
}
