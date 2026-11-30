/**
 * The installable app, on the server side: its manifest and the running build's version.
 * docs/pwa.md explains the whole thing.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MetadataRoute } from 'next';

/**
 * Where the manifest is served. Linked ONLY from the signed-in console's layout
 * (src/app/console/layout.tsx). Deliberately not Next's `app/manifest.ts` convention: that file
 * is linked from every page of the site, customers' pages (/l/…) and the sign-in page included,
 * and customers must never be offered to install the app (DECISIONS PWA-1). A test fails if
 * src/app/manifest.* is ever added (tests/integration/pwa.test.ts).
 */
export const APP_MANIFEST_PATH = '/app.webmanifest';

/** The console's own colour: its top bar and pages are white (src/app/console/_components/shell.tsx). */
export const APP_THEME_COLOR = '#ffffff';

export const APPLE_TOUCH_ICON = '/pwa/apple-touch-icon.png';

/** Nothing in it is personal, so it needs no sign-in (browsers fetch a manifest without cookies). */
export function appManifest(): MetadataRoute.Manifest {
  return {
    id: '/console',
    name: 'SAI Console',
    short_name: 'SAI',
    description: 'Student Agencies Inc.: the SAI Console for staff and managers.',
    // Opens at the console. The scope is the whole site so that Microsoft sign-in (which starts
    // at /login and returns to /api/auth/microsoft/callback) stays inside the installed app
    // (DECISIONS PWA-2). Customer pages are in scope too, but they never link this manifest,
    // so a customer is never offered the app.
    start_url: '/console',
    scope: '/',
    display: 'standalone',
    background_color: APP_THEME_COLOR,
    theme_color: APP_THEME_COLOR,
    lang: 'en-US',
    dir: 'ltr',
    categories: ['business', 'productivity'],
    prefer_related_applications: false,
    icons: [
      { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/pwa/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}

let version: string | undefined;

/**
 * The running build: Next.js writes a new id into .next/BUILD_ID on every `next build`, so each
 * deploy has its own. "development" when there is no build (npm run dev).
 * The console names its service worker after it (a new deploy installs a new worker) and an open
 * console compares it with /api/version to say "A new version is available".
 */
export function buildVersion(): string {
  if (version === undefined) {
    try {
      const id = fs.readFileSync(path.join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').trim();
      version = /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : 'development';
    } catch {
      version = 'development';
    }
  }
  return version;
}
