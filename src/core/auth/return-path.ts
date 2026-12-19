/**
 * Where to go after signing in. A sign-in started from a portal's own sign-in page (for example a
 * crew's field app) returns there instead of the console.
 *
 * Only a path on this site is accepted, and only under /console or /field: anything else (another
 * site, "//host", a backslash, odd characters) falls back to /console, so the parameter can never
 * send someone to another site.
 */
export const RETURN_COOKIE = 'sai_return_to';

const SAFE = /^\/(console|field)(\/[A-Za-z0-9_-]+)*\/?$/;

export function safeReturnPath(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 200) return '/console';
  return SAFE.test(raw) ? raw : '/console';
}
