# The installable app (PWA)

The SAI Console can be installed from the browser and opened from its own icon, full-screen,
on iPhone, iPad, Android, Mac and Windows. It is the same website and the same code: no app
store, no native wrapper. Decisions and their reasons: `docs/DECISIONS.md`, "PWA-…".

Who it is for: staff and managers (the CTO, the CEO and President, each business's general
managers). **Customers never get it:** their pages (`/l/…`: estimates, signing, paying an
invoice) stay ordinary web pages and never offer to install.

## The pieces

| Piece | Where | What it does |
| --- | --- | --- |
| Manifest | `src/app/app.webmanifest/route.ts` → `/app.webmanifest` | Name, icons, colours, opens at `/console`, full-screen (`standalone`) |
| Link to it, iPhone tags | `src/app/console/layout.tsx` (`metadata`, `viewport`) | Only console pages link the manifest; `viewport-fit=cover` and the Apple web-app tags |
| Icons | `public/pwa/*.png` (made by `npm run pwa:icons`) | 192, 512, 512 maskable, 180 Apple touch icon; drawn from the "SAI" monogram |
| Service worker | `public/sw.js` (hand-written) | Keeps static files; shows the offline page |
| Offline page | `public/offline.html` | "You're offline. Reconnect to keep working" |
| Browser side | `src/app/_components/pwa.tsx` | Registers the worker, "new version" message, "Install app", sign-out clean-up, opens other sites outside the app |
| Version | `buildVersion()` in `src/server/pwa.ts`, `/api/version` | The running build, so an open app knows when a new one is deployed |
| Headers | `next.config.ts` (`headers()`) | `sw.js` and the offline page are never cached by the browser; icons for a day |
| Safe areas | `src/app/globals.css` (`--safe-*`) and the shell | Nothing hides under the notch, the status bar or the home bar |

## What is stored on the device (read this before changing `sw.js`)

The console shows customers, invoices and payments. Whatever a service worker keeps stays on
the device, readable by anyone who can open the browser's storage. So the worker keeps
**only files that are the same for everyone and contain no data**:

- `/_next/static/…`: the built JavaScript, CSS and fonts. Their names are a hash of their
  content, so a kept copy can never be out of date.
- `/offline.html` and the four icons in `/pwa/`.

It **never** keeps a page (HTML), the data Next.js loads for a page (`?_rsc=`), an API answer,
a server action's answer, a download, an image from `/_next/image`, or anything from another
site. Those requests (other than pages) go to the network exactly as if there were no worker.
Console pages do pass through the worker, only so it can show the offline page when the network
fails; a page is always fetched from the network and never stored. A static answer is not kept
if it was redirected, is HTML, or is marked `private` or `no-store`; part-file (Range) requests
are left to the network. A test checks the caches after a manager has browsed (tests/e2e-pwa).

Other rules the worker follows:

- **Scope `/console`.** It never runs on customer pages, the sign-in page or the API. (A scope
  is a prefix, so it would also cover a future top-level path starting `/console…` such as
  `/console-x`; there is none, and there should not be.)
- **Only console pages fill the cache.** A static file requested by any other page (for
  example the sign-in page, after signing out) is not kept.
- **Signing out deletes every cache**, and so does opening the sign-in page (which also covers
  a session that ran out). After the next sign-in, the first console page puts the offline page
  and the icons back (they hold nothing personal).
- **One cache per build** (`sai-static-<build id>`). A new deploy installs a new worker, which
  deletes every older cache when it starts.

## Updates

A deploy changes the build id. An open console asks `/api/version` every 10 minutes and when it
comes back to the screen; when the answer differs, and a second check a few seconds later
agrees (during a deploy, old and new servers answer side by side for a few minutes), it shows
**"A new version is available. Refresh"**. Nothing reloads by itself. The person refreshes when they are ready (or "Not now").

Pages are never served from a cache, so a refresh always gets the new version.

## Installing

- **Chrome and Edge (Android, Windows, Mac, Chromebook):** "Install app" in the sidebar (on a
  phone: the menu ☰) opens the browser's own install dialog. The browser's address-bar
  install icon works too.
- **iPhone and iPad:** "Install app" shows the steps: Share → Add to Home Screen → Add.
- **Safari on a Mac:** "Install app" shows File → Add to Dock.
- **The button is always there, so anyone can install the app again.** Once Chrome or Edge
  have installed it they stop offering their dialog; the button then shows a sheet: where to
  open the installed app, and how to remove it and install it again. Inside the installed app
  it reads **"Reinstall app"** and shows the remove-then-add steps for that device (handy when
  the icon changes: iPhone keeps the old icon until the app is added again).
- **Firefox:** the button explains that Firefox cannot install apps and points to Chrome, Edge
  or Safari.

## Inside the installed app

- No browser back button: every detail page has a "←" link back (a test checks the HHMC ones).
- Links to other sites (Google Maps, Stripe…) open in the browser, not inside the app.
- **Microsoft sign-in stays inside the app.** It is a plain page-to-page redirect (no pop-up):
  `/login` → Microsoft → `/api/auth/microsoft/callback` → `/console`. The app's scope is the
  whole site (`/`), so the return address is inside the app. On iPhone this is the pattern
  that keeps the session in the app; it still needs the check on a real iPhone in the PR's
  device checklist (DECISIONS PWA-6).

## Trying it locally

The worker only runs in a production build (in development every save changes the code):

```bash
npm run build && npm start
```

Then open <http://localhost:3000>, sign in, and look at DevTools → Application. (`localhost`
counts as secure, so it installs without HTTPS.)

## Tests

- `tests/e2e-pwa/pwa.spec.ts` (production build, `npm run test:e2e:pwa`, also run by
  `npm run test:e2e`): manifest and where it is linked, worker registration, what the caches
  hold after a manager browses, the offline page, sign-out, the update message, the install
  button and the iPhone steps, Chrome's installability check.
- `tests/e2e/navigation.spec.ts`: every HHMC detail page has a way back.
- `tests/integration/pwa.test.ts`: the manifest's content, no `src/app/manifest.*`, the worker's
  rules.

## Not done (possible next steps)

- Push notifications (needs a decision on what is worth a notification, and a VAPID key).
- Working offline (seeing or changing data with no connection). Deliberately not done: it would
  mean keeping customer and payment data on the device.
