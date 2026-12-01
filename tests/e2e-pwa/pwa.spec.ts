/**
 * The installable app (docs/pwa.md), on a PRODUCTION build: the service worker only runs there.
 * Signed in as a general manager (the demo site's HHMC manager), on fake data.
 *
 *   npm run test:e2e:pwa      (also part of npm run test:e2e)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO_TEST_ENV } from '../e2e-demo/demo-env';

const APP = '/console/hhmc/live/app';
const MANAGER = { email: 'gm@demo.example', password: 'test-gm-password-1' };
const SHOTS = path.resolve(__dirname, '..', '..', 'docs', 'screenshots', 'pwa');

async function passGate(page: Page) {
  await page.goto('/access');
  await page.getByLabel('Access password').fill(DEMO_TEST_ENV.DEMO_ACCESS_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).not.toHaveURL(/\/access/);
}

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(MANAGER.email);
  await page.getByLabel('Password').fill(MANAGER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/console/, { timeout: 30_000 });
}

async function managerPage(browser: Browser, options: Parameters<Browser['newContext']>[0] = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await passGate(page);
  await signIn(page);
  return { context, page };
}

/**
 * Waits until the service worker controls this page. On the very first visit the page may have
 * started loading before the worker finished installing; like a person's next visit, a reload
 * then puts it under the worker.
 */
async function waitForWorker(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

/** Everything in Cache Storage: each entry's address and what kind of content it is. */
async function cacheContents(page: Page) {
  return page.evaluate(async () => {
    const entries: { cache: string; url: string; type: string }[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        entries.push({ cache: name, url: request.url, type: response?.headers.get('content-type') ?? '' });
      }
    }
    return entries;
  });
}

const manifestHref = (page: Page) => page.locator('link[rel="manifest"]').getAttribute('href', { timeout: 2_000 }).catch(() => null);

/** A real customer page (/l/…): an estimate link made the way a manager makes one. */
async function customerLinkPath(page: Page): Promise<string> {
  const tag = Date.now().toString(36);
  await page.goto(`${APP}/leads/new`);
  await page.getByLabel('First name').fill('Pwa');
  await page.getByLabel('Last name').fill(`Mover${tag}`);
  await page.getByLabel('Email').fill(`pwa.${tag}@example.com`);
  await page.getByLabel('Move date').fill(new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10));
  await page.getByRole('button', { name: 'Add lead' }).click();
  await page.getByRole('button', { name: 'Convert to job' }).click();
  await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f-]{36}$/);
  await page.getByLabel('Item', { exact: true }).selectOption({ label: '2 Men · $195.00/hour' });
  await page.getByLabel('Qty (hour)').fill('2');
  await page.getByRole('button', { name: 'Add line' }).click();
  await expect(page.getByText('Line added.')).toBeVisible();
  await page.getByRole('button', { name: 'Make estimate' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Make estimate', exact: true }).click();
  await page.getByRole('button', { name: 'Copy link' }).click();
  return new URL(await page.getByLabel('Customer link').inputValue()).pathname;
}

test.beforeAll(() => fs.mkdirSync(SHOTS, { recursive: true }));

test('the manifest is valid, linked from console pages only, and its icons load', async ({ browser, request }) => {
  const response = await request.get('/app.webmanifest');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/manifest+json');
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    name: 'SAI Console',
    short_name: 'SAI',
    display: 'standalone',
    start_url: '/console',
    scope: '/',
    id: '/console',
  });
  expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  const icons = manifest.icons as { src: string; sizes: string; purpose: string }[];
  expect(icons.map((i) => `${i.sizes} ${i.purpose}`).sort()).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
  for (const src of [...icons.map((i) => i.src), '/pwa/apple-touch-icon.png']) {
    const icon = await request.get(src);
    expect(icon.status(), src).toBe(200);
    expect(icon.headers()['content-type'], src).toBe('image/png');
  }

  const { context, page } = await managerPage(browser);
  // Console pages link it, with the iPhone details.
  for (const path of ['/console', APP, `${APP}/jobs`, '/console/hhmc']) {
    await page.goto(path);
    expect(await manifestHref(page), path).toBe('/app.webmanifest');
  }
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/pwa/apple-touch-icon.png');
  await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'SAI');
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);

  // Customer pages, sign-in and the access page: no manifest, no iPhone app tags, no worker.
  const customerPath = await customerLinkPath(page);
  const customer = await (await browser.newContext()).newPage();
  await passGate(customer);
  for (const path of [customerPath, `${customerPath}?step=sign`, '/l/not-a-real-link', '/login', '/access', '/no-such-page']) {
    await customer.goto(path);
    expect(await manifestHref(customer), path).toBeNull();
    await expect(customer.locator('meta[name="mobile-web-app-capable"]'), path).toHaveCount(0);
    await expect(customer.locator('meta[name="viewport"]'), path).not.toHaveAttribute('content', /viewport-fit/);
    expect(await customer.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length)), path).toBe(0);
  }
  await customer.context().close();

  // The same device where the manager's worker IS registered: still nothing on these pages.
  await page.goto(APP);
  await waitForWorker(page);
  const notControlled = async (path: string) => {
    await page.goto(path);
    await expect(page, path).toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    expect(await page.evaluate(() => navigator.serviceWorker.controller === null), path).toBe(true);
    expect(await manifestHref(page), path).toBeNull();
  };
  for (const path of [customerPath, '/access']) await notControlled(path);
  // Sign-in, after signing out (signed in, /login goes straight to the console).
  await page.goto(APP);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await notControlled('/login');
  await context.close();
});

test('the service worker registers for /console, serves only static files, and the build is installable', async ({ browser }) => {
  const { context, page } = await managerPage(browser);
  await page.goto(APP);
  await waitForWorker(page);
  const registration = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration('/console');
    return { scope: r?.scope, script: r?.active?.scriptURL };
  });
  expect(new URL(registration.scope!).pathname).toBe('/console');
  expect(registration.script).toMatch(/\/sw\.js\?v=[A-Za-z0-9_-]+$/);

  // The worker script must never be cached by the browser, so a deploy is picked up.
  const sw = await page.request.get(new URL(registration.script!).pathname + new URL(registration.script!).search);
  expect(sw.headers()['cache-control']).toBe('no-cache');
  expect(sw.headers()['content-type']).toContain('javascript');

  await context.close();

  // Chrome's own installability check (DevTools › Application › Manifest). Playwright's usual
  // windows are private ("incognito"), where Chrome never installs anything, so this one runs
  // in an ordinary browser profile.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sai-pwa-'));
  const ordinary = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
    baseURL: test.info().project.use.baseURL,
  });
  try {
    const page2 = ordinary.pages()[0] ?? (await ordinary.newPage());
    await passGate(page2);
    await signIn(page2);
    await page2.goto(APP);
    await waitForWorker(page2);
    const cdp = await ordinary.newCDPSession(page2);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    const { errors } = await cdp.send('Page.getAppManifest');
    // Printed for the record (the PR reports them); none may be critical.
    console.log('Chrome installability errors:', JSON.stringify(installabilityErrors));
    console.log('Chrome manifest warnings:', JSON.stringify(errors));
    expect(installabilityErrors).toEqual([]);
    expect(errors.filter((e) => e.critical)).toEqual([]);
  } finally {
    await ordinary.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

test('after a manager browses signed-in pages, the device keeps static files only', async ({ browser }) => {
  const { context, page } = await managerPage(browser);
  await page.goto(APP);
  await waitForWorker(page);
  // Pages with customers, invoices and payments on them, opened as a manager would.
  const visited: string[] = [];
  for (const path of ['', '/jobs', '/invoices', '/contacts', '/estimates', '/leads', '/schedule']) {
    await page.goto(`${APP}${path}`);
    visited.push(`${APP}${path}`);
  }
  for (const list of ['/jobs', '/invoices', '/contacts']) {
    await page.goto(`${APP}${list}`);
    const first = page.locator(`main a[href*="${APP}${list}/"]`).first();
    if (await first.count()) {
      await first.click();
      await page.waitForLoadState('networkidle');
      visited.push(page.url());
    }
  }
  // Moving around inside the app (client-side navigation, the way people use it).
  await page.getByRole('link', { name: 'Work Requests' }).first().click();
  await page.waitForLoadState('networkidle');

  const entries = await cacheContents(page);
  expect(entries.length).toBeGreaterThan(5); // it does keep something: the static files
  const allowed = ['/offline.html', '/pwa/icon-192.png', '/pwa/icon-512.png', '/pwa/icon-maskable-512.png', '/pwa/apple-touch-icon.png'];
  for (const entry of entries) {
    const url = new URL(entry.url);
    const ok = url.pathname.startsWith('/_next/static/') || allowed.includes(url.pathname);
    expect(ok, `kept something that is not a static file: ${entry.url}`).toBe(true);
    if (url.pathname !== '/offline.html') expect(entry.type, entry.url).not.toContain('text/html');
    expect(entry.type, entry.url).not.toContain('application/json');
    expect(entry.type, entry.url).not.toContain('text/x-component'); // a page's data (RSC)
    expect(url.search, entry.url).not.toContain('_rsc');
  }
  expect(entries.some((e) => new URL(e.url).pathname.startsWith('/_next/static/'))).toBe(true);
  // And nothing names a page that was visited.
  for (const url of visited) expect(entries.some((e) => e.url.includes(new URL(url, 'http://x').pathname + '?') || e.url.endsWith(new URL(url, 'http://x').pathname))).toBe(false);
  await context.close();
});

test('with no connection, a console page shows the offline page; back online, it works', async ({ browser }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    const { context, page } = await managerPage(browser, { viewport });
    await page.goto(APP);
    await waitForWorker(page);
    await context.setOffline(true);
    await page.goto(`${APP}/jobs`);
    await expect(page.getByRole('heading', { name: "You're offline" })).toBeVisible();
    await expect(page.getByText('Reconnect to keep working.')).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `offline-page-${viewport.width}.png`) });
    // The offline page reloads by itself when the connection is back.
    await context.setOffline(false);
    await expect(page.getByRole('heading', { name: 'Work Requests' })).toBeVisible({ timeout: 15_000 });
    await context.close();
  }
});

test('signing out empties every cache', async ({ browser }) => {
  const { context, page } = await managerPage(browser);
  await page.goto(APP);
  await waitForWorker(page);
  await page.goto(`${APP}/jobs`);
  expect((await cacheContents(page)).length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect.poll(() => page.evaluate(() => caches.keys().then((k) => k.length))).toBe(0);
  // Still empty a moment later (nothing on the sign-in page puts anything back).
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => caches.keys().then((k) => k.length))).toBe(0);
  await context.close();
});

test('after a deploy, an open console says a new version is available and never reloads by itself', async ({ browser }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    const { context, page } = await managerPage(browser, { viewport });
    // Stand in for a new deploy: the server now answers with another version.
    await page.route('**/api/version', (route) => route.fulfill({ json: { version: 'a-newer-build' } }));
    await page.goto(`${APP}/jobs`);
    const message = page.getByTestId('update-available');
    // Asked twice, a few seconds apart, before it is believed.
    await expect(message).toContainText('A new version is available.', { timeout: 15_000 });
    // Typing is not interrupted: the page stays as it is until the person chooses.
    await page.evaluate(() => ((window as unknown as { __marker: number }).__marker = 1));
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1);
    await page.screenshot({ path: path.join(SHOTS, `update-message-${viewport.width}.png`) });
    // "Not now" hides it; "Refresh" reloads.
    if (viewport.width === 1440) {
      await message.getByRole('button', { name: 'Refresh' }).click();
      await page.waitForLoadState('load');
      expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBeUndefined();
    } else {
      await message.getByRole('button', { name: 'Not now' }).click();
      await expect(message).toHaveCount(0);
    }
    await context.close();
  }
  // With no new deploy, nothing is shown.
  const { context, page } = await managerPage(browser);
  await page.goto(`${APP}/jobs`);
  await page.waitForTimeout(7000);
  await expect(page.getByTestId('update-available')).toHaveCount(0);
  await context.close();
});

/**
 * Makes pages in this window look like the installed app (display-mode: standalone), the way
 * Chrome and Safari report it. (Chrome's own media emulation does not cover display-mode.)
 */
async function asInstalledApp(context: BrowserContext) {
  await context.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      if (/display-mode:\s*standalone/.test(query)) {
        const list = original('(min-width: 0px)'); // always true
        return Object.defineProperty(list, 'media', { value: query });
      }
      return original(query);
    };
  });
}

/** Pretends Chrome has just said "this site can be installed", with a prompt that records use. */
async function offerInstall(page: Page) {
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & Record<string, unknown>;
    event.prompt = () => {
      (window as unknown as { __prompted: boolean }).__prompted = true;
      return Promise.resolve();
    };
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(event);
  });
}

test('"Install app": the browser prompt on Chrome and Edge, and always a way to install again', async ({ browser }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    const { context, page } = await managerPage(browser, { viewport });
    await page.goto(APP);
    await offerInstall(page);
    if (viewport.width === 375) await page.getByRole('button', { name: 'Open menu' }).click();
    const button = page.getByTestId('install-app').last();
    await expect(button).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `install-button-${viewport.width}.png`) });
    await button.click();
    expect(await page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted)).toBe(true);
    // Once installed (Chrome stops offering its dialog), the button stays and shows the steps:
    // how to open the installed app, and how to remove it and install it again.
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(button).toHaveText('Install app');
    await button.click();
    const sheet = page.getByTestId('install-steps');
    await expect(sheet).toContainText('already installed');
    await expect(sheet).toContainText('Uninstall SAI Console');
    await page.screenshot({ path: path.join(SHOTS, `install-again-sheet-${viewport.width}.png`) });
    await context.close();
  }
  // Inside the installed app itself: "Reinstall app", with the remove-then-add steps.
  const { context, page } = await managerPage(browser);
  await asInstalledApp(context);
  await page.goto(APP);
  await offerInstall(page); // ignored inside the app
  const button = page.getByTestId('install-app').last();
  await expect(button).toHaveText('Reinstall app');
  await button.click();
  await expect(page.getByTestId('install-steps')).toContainText('Reinstall the app');
  await expect(page.getByTestId('install-steps')).toContainText('Uninstall SAI Console');
  await page.screenshot({ path: path.join(SHOTS, 'reinstall-sheet-1440.png') });
  expect(await page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted)).toBeUndefined();
  await context.close();
});

test('"Install app" on iPhone and iPad shows the Add to Home Screen steps', async ({ browser }) => {
  const iphone = devices['iPhone 13'];
  for (const [name, options] of [
    ['375', { ...iphone, defaultBrowserType: undefined, viewport: { width: 375, height: 812 } }],
    ['1440', { userAgent: devices['iPad Pro 11'].userAgent.replace('iPad; CPU OS', 'Macintosh; Intel Mac OS X'), viewport: { width: 1440, height: 900 }, hasTouch: true }],
  ] as const) {
    const { context, page } = await managerPage(browser, options as Parameters<Browser['newContext']>[0]);
    if (name === '1440') await page.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 }));
    await page.goto(APP);
    if (name === '375') await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByTestId('install-app').last().click();
    const sheet = page.getByTestId('install-steps');
    await expect(sheet).toContainText('Add to Home Screen');
    await expect(sheet).toContainText('Share');
    await page.screenshot({ path: path.join(SHOTS, `iphone-install-sheet-${name}.png`) });
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    await context.close();
  }
});

test('inside the installed app, links to other sites open outside it', async ({ browser }) => {
  const { context, page } = await managerPage(browser);
  await asInstalledApp(context);
  // The test machine has no internet: a stand-in for the other site.
  await context.route('https://example.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' }));
  await page.goto(APP);
  // An ordinary link to another site, as it might appear in a note or an email preview.
  await page.evaluate(() => {
    const a = document.createElement('a');
    a.href = 'https://example.com/elsewhere';
    a.textContent = 'Somewhere else';
    a.id = 'external-test-link';
    document.querySelector('main')!.append(a);
  });
  const popup = context.waitForEvent('page');
  await page.locator('#external-test-link').click();
  const opened = await popup;
  await opened.waitForLoadState();
  expect(opened.url()).toContain('example.com/elsewhere');
  expect(page.url()).toContain(APP); // the app itself stayed where it was
  await context.close();
});
