/**
 * The installable app (docs/pwa.md): the manifest, where it may be linked from, and the service
 * worker's rules. The worker (public/sw.js) runs here in a sandbox with a fake browser around
 * it, so its decisions are checked request by request. Browser behaviour: tests/e2e-pwa.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { bypassesAccessGate } from '@/core/demo/demo';
import { APP_MANIFEST_PATH, appManifest, buildVersion } from '@/server/pwa';

const root = path.resolve(__dirname, '..', '..');

describe('the manifest', () => {
  it('describes an installable app that opens at the console, full-screen', () => {
    const m = appManifest();
    expect(m).toMatchObject({ name: 'SAI Console', short_name: 'SAI', display: 'standalone', start_url: '/console', id: '/console', scope: '/' });
    const icons = m.icons ?? [];
    expect(icons.map((i) => `${i.sizes} ${i.purpose}`).sort()).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
    for (const icon of [...icons.map((i) => i.src), '/pwa/apple-touch-icon.png']) {
      expect(fs.existsSync(path.join(root, 'public', icon)), icon).toBe(true);
    }
  });

  it("is not Next's app/manifest convention, which would link it from customers' pages too", () => {
    // app/manifest.(ts|js|json|webmanifest) is linked from EVERY page of the site. Customers
    // must never be offered to install the app, so the manifest lives at /app.webmanifest and
    // only the console layout links it. See src/server/pwa.ts.
    const found = fs.readdirSync(path.join(root, 'src', 'app')).filter((name) => /^manifest\./.test(name));
    expect(found).toEqual([]);
    expect(APP_MANIFEST_PATH).toBe('/app.webmanifest');
  });

  it('is linked from the console layout and from nowhere else', () => {
    const linking: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name) && /APP_MANIFEST_PATH|manifest:\s*['"]/.test(fs.readFileSync(full, 'utf8')))
          linking.push(path.relative(root, full));
      }
    };
    walk(path.join(root, 'src', 'app'));
    expect(linking).toEqual(['src/app/console/layout.tsx']);
  });

  it('the app files pass the demo access gate (browsers fetch them without cookies); nothing else new does', () => {
    for (const p of ['/app.webmanifest', '/sw.js', '/offline.html', '/pwa/icon-192.png']) expect(bypassesAccessGate(p), p).toBe(true);
    for (const p of ['/console', '/api/version', '/l/abc', '/pwa', '/pwa/other.png', '/sw.js.map']) expect(bypassesAccessGate(p), p).toBe(false);
  });

  it('knows which build is running', () => {
    expect(buildVersion()).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });
});

// ---------------------------------------------------------------- the service worker

type Listener = (event: unknown) => void;
type FakeResponse = { status: number; type: string; redirected: boolean; headers: { get(name: string): string | null }; url: string; clone(): FakeResponse };

function response(
  url: string,
  { status = 200, type = 'basic', cacheControl = '', contentType = 'application/javascript', redirected = false } = {},
): FakeResponse {
  // Like real Headers: names are case-insensitive.
  const values: Record<string, string> = { 'cache-control': cacheControl, 'content-type': contentType };
  const headers = { get: (name: string) => values[name.toLowerCase()] ?? null };
  const r: FakeResponse = { status, type, redirected, headers, url, clone: () => r };
  return r;
}

/** Loads public/sw.js with a fake `self`, caches and network. */
function loadWorker(clientUrls: Record<string, string> = {}, answer: (url: string) => FakeResponse = (url) => response(url)) {
  const listeners: Record<string, Listener> = {};
  const store = new Map<string, Map<string, FakeResponse>>();
  const network: string[] = [];
  let online = true;
  const cachesApi = {
    open: async (name: string) => {
      if (!store.has(name)) store.set(name, new Map());
      const cache = store.get(name)!;
      return {
        put: async (req: { url: string } | string, res: FakeResponse) => cache.set(typeof req === 'string' ? req : req.url, res),
        addAll: async (reqs: { url: string }[]) => reqs.forEach((r) => cache.set(new URL(r.url, 'https://sai.test').href, response(r.url))),
      };
    },
    match: async (req: { url: string } | string) => {
      const url = new URL(typeof req === 'string' ? req : req.url, 'https://sai.test').href;
      for (const cache of store.values()) if (cache.has(url)) return cache.get(url);
      return undefined;
    },
    keys: async () => [...store.keys()],
    delete: async (name: string) => store.delete(name),
  };
  const self = {
    location: { href: 'https://sai.test/sw.js?v=build-2', origin: 'https://sai.test' },
    addEventListener: (type: string, fn: Listener) => (listeners[type] = fn),
    skipWaiting: async () => {},
    registration: { navigationPreload: { enable: async () => {} } },
    clients: {
      claim: async () => {},
      get: async (id: string) => (clientUrls[id] ? { url: clientUrls[id] } : undefined),
    },
  };
  class FakeRequest {
    url: string;
    constructor(url: string) {
      this.url = new URL(url, 'https://sai.test').href;
    }
  }
  const sandbox = {
    self,
    caches: cachesApi,
    URL,
    Request: FakeRequest,
    Response: class {
      constructor(public body: string, public init: unknown) {}
    },
    fetch: async (req: { url: string }) => {
      if (!online) throw new TypeError('Failed to fetch');
      network.push(req.url);
      return answer(req.url);
    },
    console,
    Promise,
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public', 'sw.js'), 'utf8'), sandbox);

  /** Sends one request through the worker. `handled` = the worker answered it itself. */
  async function request(url: string, { method = 'GET', mode = 'no-cors', clientId = 'console-page', range = '' } = {}) {
    let answer: Promise<FakeResponse> | undefined;
    const waits: Promise<unknown>[] = [];
    listeners.fetch({
      request: { url: new URL(url, 'https://sai.test').href, method, mode, headers: { get: (n: string) => (n.toLowerCase() === 'range' && range ? range : null) } },
      clientId,
      preloadResponse: Promise.resolve(undefined),
      respondWith: (p: Promise<FakeResponse>) => (answer = p),
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    const result = answer ? await answer : undefined;
    await Promise.all(waits);
    return { handled: answer !== undefined, response: result };
  }
  const kept = () => [...store.values()].flatMap((c) => [...c.keys()].map((u) => new URL(u).pathname + new URL(u).search));
  return {
    listeners,
    store,
    network,
    request,
    kept,
    setOnline: (value: boolean) => (online = value),
    async lifecycle(event: 'install' | 'activate') {
      const waits: Promise<unknown>[] = [];
      listeners[event]({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.all(waits);
    },
  };
}

describe('the service worker', () => {
  const consolePage = { 'console-page': 'https://sai.test/console/hhmc/live/app/jobs', 'login-page': 'https://sai.test/login' };

  it('keeps only static files, and only for console pages', async () => {
    const sw = loadWorker(consolePage);
    await sw.lifecycle('install');
    const precached = sw.kept().sort();
    expect(precached).toEqual(['/offline.html', '/pwa/apple-touch-icon.png', '/pwa/icon-192.png', '/pwa/icon-512.png', '/pwa/icon-maskable-512.png']);

    // A built script: answered by the worker and kept.
    expect((await sw.request('/_next/static/chunks/app-1a2b3c.js')).handled).toBe(true);
    expect(sw.kept()).toContain('/_next/static/chunks/app-1a2b3c.js');
    // Asked again: from the kept copy, not the network.
    const before = sw.network.length;
    await sw.request('/_next/static/chunks/app-1a2b3c.js');
    expect(sw.network.length).toBe(before);

    // The same file asked for by a page outside the console (e.g. sign-in after signing out): not kept.
    await sw.request('/_next/static/chunks/login-9z.js', { clientId: 'login-page' });
    await sw.request('/_next/static/chunks/unknown-8y.js', { clientId: '' });
    expect(sw.kept()).not.toContain('/_next/static/chunks/login-9z.js');
    expect(sw.kept()).not.toContain('/_next/static/chunks/unknown-8y.js');
  });

  it('never touches pages\' data, the API, server actions, images, downloads or other sites', async () => {
    const sw = loadWorker(consolePage);
    await sw.lifecycle('install');
    const untouched = [
      { url: '/console/hhmc/live/app/jobs?_rsc=abc12' }, // a page's data (React Server Components)
      { url: '/console/hhmc/live/app/invoices/123' },
      { url: '/api/version' },
      { url: '/api/health' },
      { url: '/console/hhmc/live/files/abc' }, // a document download
      { url: '/l/some-customer-link' },
      { url: '/_next/image?url=%2Fx.png&w=64&q=75' },
      { url: '/app.webmanifest' },
      { url: '/console/hhmc/live/app/jobs', method: 'POST' }, // a server action
      { url: '/_next/static/chunks/x.js', method: 'POST' },
      { url: 'https://jstest.authorize.net/v3/AcceptUI.js' },
      { url: 'https://maps.googleapis.com/maps/api/js' },
    ];
    for (const r of untouched) expect((await sw.request(r.url, { method: r.method ?? 'GET' })).handled, `${r.method ?? 'GET'} ${r.url}`).toBe(false);
    expect(sw.kept().every((p) => p.startsWith('/_next/static/') || p === '/offline.html' || p.startsWith('/pwa/'))).toBe(true);
  });

  it('a page always comes from the network; with no connection, the offline page', async () => {
    const sw = loadWorker(consolePage);
    await sw.lifecycle('install');
    const page = await sw.request('/console/hhmc/live/app/jobs', { mode: 'navigate' });
    expect(page.handled).toBe(true);
    expect(page.response?.url).toBe('https://sai.test/console/hhmc/live/app/jobs');
    expect(sw.kept()).not.toContain('/console/hhmc/live/app/jobs');

    sw.setOnline(false);
    const offline = await sw.request('/console/hhmc/live/app/invoices', { mode: 'navigate' });
    expect(offline.response?.url).toBe('https://sai.test/offline.html');
  });

  it('a server error is shown as it is, not hidden behind the offline page', async () => {
    const sw = loadWorker(consolePage);
    await sw.lifecycle('install');
    const failed = response('https://sai.test/console', { status: 500 });
    const listeners = sw.listeners;
    let answer: Promise<FakeResponse> | undefined;
    listeners.fetch({
      request: { url: 'https://sai.test/console', method: 'GET', mode: 'navigate', headers: { get: () => null } },
      clientId: '',
      preloadResponse: Promise.resolve(failed),
      respondWith: (p: Promise<FakeResponse>) => (answer = p),
      waitUntil: () => {},
    });
    expect((await answer!).status).toBe(500);
  });

  it('a new version deletes every older cache when it starts', async () => {
    const sw = loadWorker(consolePage);
    sw.store.set('sai-static-build-1', new Map([['https://sai.test/_next/static/old.js', response('/_next/static/old.js')]]));
    sw.store.set('something-else', new Map());
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect([...sw.store.keys()]).toEqual(['sai-static-build-2']);
  });

  it('after signing out (caches deleted), the next console page puts the offline page back', async () => {
    const sw = loadWorker(consolePage);
    await sw.lifecycle('install');
    sw.store.clear();
    await sw.request('/console', { mode: 'navigate' });
    expect(sw.kept()).toContain('/offline.html');
  });

  it('does not keep an answer the server marks no-store, an error, or a redirect', async () => {
    const odd: Record<string, FakeResponse> = {
      '/_next/static/a.js': response('/_next/static/a.js', { cacheControl: 'no-store' }),
      '/_next/static/b.js': response('/_next/static/b.js', { status: 404 }),
      // A redirect followed to some page: what a browser really reports (200, basic, redirected).
      '/_next/static/c.js': response('/_next/static/c.js', { redirected: true }),
      '/_next/static/d.js': response('/_next/static/d.js', { type: 'cors' }),
      '/_next/static/e.js': response('/_next/static/e.js', { contentType: 'text/html; charset=utf-8' }),
      '/_next/static/f.js': response('/_next/static/f.js', { cacheControl: 'private, max-age=60' }),
    };
    const sw = loadWorker(consolePage, (url) => odd[new URL(url).pathname] ?? response(url));
    for (const p of Object.keys(odd)) {
      const r = await sw.request(p);
      expect(r.handled, p).toBe(true); // answered (from the network)…
      expect(sw.kept(), p).not.toContain(p); // …but not kept
    }
    // Part of a file (Range): left to the network entirely.
    expect((await sw.request('/_next/static/media/clip.mp4', { range: 'bytes=0-99' })).handled).toBe(false);
  });
});
