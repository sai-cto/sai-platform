/*
 * SAI Console service worker. Hand-written, no library. Read docs/pwa.md before changing it.
 *
 * It does two things and nothing else:
 *   1. Keeps a copy of STATIC, NON-PERSONAL files: Next.js's built JavaScript, CSS and fonts
 *      (/_next/static/…: named after their own content, the same for everyone, never changed),
 *      the app icons and the offline page. That makes the installed app open quickly.
 *   2. When a console page cannot be loaded because there is no connection, shows the offline
 *      page ("You're offline. Reconnect to keep working").
 *
 * It NEVER keeps a page (HTML), an API answer, a server action's answer, a download, an image
 * from /_next/image, or anything else that could carry data: the console holds customer,
 * invoice and payment details, and whatever is kept here stays on the device. Every other
 * request goes to the network untouched, except that console pages pass through the worker
 * (always fetched from the network, never kept) so it can show the offline page.
 *
 * Scope: the console registers it for /console only, so it never runs on customer pages
 * (/l/…), the sign-in page or anything else.
 *
 * Signed-out: static files are kept only for requests made BY a console page. Signing out
 * (and the sign-in page itself) deletes every cache; see src/app/_components/pwa.tsx.
 *
 * Versions: the console registers /sw.js?v=<build id>. A new deploy has a new build id, so the
 * browser installs a new worker, and the new worker deletes every older cache when it starts.
 */

const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = `sai-static-${VERSION}`;
const OFFLINE_URL = '/offline.html';

/** Fetched when the worker installs, so the offline page works with no connection. */
const PRECACHE = [
  OFFLINE_URL,
  '/pwa/icon-192.png',
  '/pwa/icon-512.png',
  '/pwa/icon-maskable-512.png',
  '/pwa/apple-touch-icon.png',
];

/** The only files ever kept. Everything here is built from the code and the same for everyone. */
function isStaticFile(url) {
  return url.pathname.startsWith('/_next/static/') || PRECACHE.includes(url.pathname);
}

/** Is this request made by a page inside the console (a signed-in page)? */
async function fromConsolePage(clientId) {
  if (!clientId) return false;
  const client = await self.clients.get(clientId);
  if (!client) return false;
  const path = new URL(client.url).pathname;
  return path === '/console' || path.startsWith('/console/');
}

async function precache() {
  const cache = await caches.open(CACHE);
  // "reload": straight from the server, never from the browser's own HTTP cache.
  await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Every cache except this version's: older versions, and anything else on this site.
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)));
      // Lets the browser start loading a page while the worker wakes up (faster opening).
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      // Taking over open pages is safe: this worker never serves a page from a cache, and the
      // static files it keeps are named after their content. It does not reload anything.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Server actions, form posts and every other change go straight to the server.
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Other sites (Authorize.net, Google Maps, Microsoft sign-in): not ours, not touched.
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(pageOrOffline(event));
    return;
  }
  // A part of a file (Range, used by audio and video) is left to the network: a kept copy is
  // always the whole file.
  if (isStaticFile(url) && !request.headers.get('Range')) {
    event.respondWith(staticFile(event));
  }
  // Anything else: no respondWith, so the browser asks the network exactly as without a worker.
});

/** A page: always from the network. With no connection at all, the offline page instead. */
async function pageOrOffline(event) {
  try {
    const preloaded = await event.preloadResponse;
    const response = preloaded || (await fetch(event.request));
    // Signing out deletes the caches; put the offline page back for next time.
    event.waitUntil(ensureOfflinePage());
    return response;
  } catch {
    const offline = await caches.match(OFFLINE_URL);
    return (
      offline ||
      new Response("You're offline. Reconnect to keep working.", {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }
}

async function ensureOfflinePage() {
  if (!(await caches.match(OFFLINE_URL))) await precache().catch(() => {});
}

/** A static file: the kept copy if there is one, otherwise the network (and keep a copy). */
async function staticFile(event) {
  const request = event.request;
  const kept = await caches.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  const cacheControl = response.headers.get('Cache-Control') || '';
  const keep =
    response.status === 200 &&
    response.type === 'basic' &&
    // Never keep the answer of a redirect (it could be a sign-in or access page put in front of
    // a static address one day), a page, or anything the server marks private.
    !response.redirected &&
    !(response.headers.get('Content-Type') || '').includes('text/html') &&
    !cacheControl.includes('no-store') &&
    !cacheControl.includes('private') &&
    (await fromConsolePage(event.clientId));
  if (keep) {
    const copy = response.clone();
    event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
  }
  return response;
}
