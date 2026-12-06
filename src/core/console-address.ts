/**
 * THE CONSOLE'S OWN ADDRESS (APP_URL, e.g. "https://console.studentagencies.com") and the old
 * addresses that send people to it (CONSOLE_REDIRECT_FROM: hosts, comma-separated, such as the
 * ECS Express endpoint "sa-….ecs.us-east-1.on.aws"). docs/aws.md "The console's address".
 *
 * A person who opens an old address (a bookmark, an old email, the app installed from it) is
 * sent to the same page on the new one. Only what a person opens is moved:
 *   - GET and HEAD only: a form or server action posted to the old address is served as before;
 *   - never /api/…: the load balancer's health check, the scheduler, payment webhooks and the
 *     website's quote form keep calling the old address and keep working;
 *   - never the installed app's own files (/sw.js, /app.webmanifest, /offline.html, /pwa/…), so
 *     an app installed from the old address keeps updating cleanly while it lands on the new one.
 * Off unless both APP_URL and CONSOLE_REDIRECT_FROM are set; never redirects to the same host.
 * The redirect is temporary (307), so browsers do not remember it and it can be undone.
 */

export type ConsoleAddressDecision = { action: 'pass' } | { action: 'redirect'; location: string };

const KEEP = [/^\/api\//, /^\/_next\//, /^\/sw\.js$/, /^\/app\.webmanifest$/, /^\/offline\.html$/, /^\/pwa\//];

/** The console's address (origin, no trailing slash), or null when APP_URL is not a valid https URL. */
export function consoleOrigin(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    const url = new URL(env.APP_URL ?? '');
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** The old hosts (lower case) that send people to the console's address. */
export function oldConsoleHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.CONSOLE_REDIRECT_FROM ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

/** What to do with a request that arrived for `host`. `search` includes its "?" (or is empty). */
export function consoleAddressDecision(
  request: { host: string; method: string; pathname: string; search: string },
  env: NodeJS.ProcessEnv = process.env,
): ConsoleAddressDecision {
  const origin = consoleOrigin(env);
  const host = request.host.toLowerCase();
  if (!origin || host === new URL(origin).host) return { action: 'pass' };
  if (!oldConsoleHosts(env).includes(host)) return { action: 'pass' };
  if (request.method !== 'GET' && request.method !== 'HEAD') return { action: 'pass' };
  if (KEEP.some((pattern) => pattern.test(request.pathname))) return { action: 'pass' };
  return { action: 'redirect', location: `${origin}${request.pathname}${request.search}` };
}
