'use client';

/**
 * The installable app, on the browser side. docs/pwa.md explains it all; in short:
 *
 *  - <AppRuntime>: registers the service worker (public/sw.js) for /console, shows "A new
 *    version is available" after a deploy, and, inside the installed app, opens links to other
 *    sites outside the app.
 *  - <InstallAppButton>: "Install app" in the sidebar, always there so the app can be
 *    installed again. Chrome and Edge, when they can install it: their own install dialog.
 *    Otherwise a short sheet with this device's steps, including how to remove and reinstall
 *    it. Inside the installed app it reads "Reinstall app".
 *  - clearAppCaches(): run on sign-out and on the sign-in page.
 *
 * None of this touches data: the worker keeps static files only.
 */
import { Download, RefreshCw, Share, SquarePlus, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';

/** The service worker's own address. ?v= is the build, so each deploy installs a new worker. */
const workerUrl = (version: string) => `/sw.js?v=${encodeURIComponent(version)}`;
const WORKER_SCOPE = '/console';

/** How often an open console checks whether a new version was deployed. */
const UPDATE_CHECK_MS = 10 * 60 * 1000;
/** A new version is believed only when asked twice, this far apart (see the update check). */
const UPDATE_CONFIRM_MS = 5 * 1000;

// ---------------------------------------------------------------- caches

/** Deletes every cache this site keeps on the device (static files only, but still). */
export async function clearAppCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  } catch {
    // Storage can be unavailable (private browsing, blocked site data). Nothing to clear then.
  }
}

/** On the sign-in page: whoever was here before is signed out, so their caches go too. */
export function ClearAppCaches() {
  useEffect(() => {
    void clearAppCaches();
  }, []);
  return null;
}

// ---------------------------------------------------------------- where we are running

/** Running as the installed app (its own window, no browser bar)? */
export function isInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    // Safari on iPhone and iPad (home-screen apps)
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

type Platform = 'ios' | 'mac-safari' | 'android' | 'firefox' | 'desktop';

function platform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; a touch screen gives it away.
  const iPad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/.test(ua) || iPad) return 'ios';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Android/.test(ua)) return 'android';
  const safari =
    /Safari\//.test(ua) && !/Chrome\/|Chromium\/|CriOS|FxiOS|EdgiOS|Edg\/|OPR\//.test(ua);
  if (/Macintosh/.test(ua) && safari) return 'mac-safari';
  return 'desktop'; // Chrome or Edge on a computer
}

// ---------------------------------------------------------------- Chrome and Edge's install prompt

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

/**
 * Chrome and Edge announce "this site can be installed" once, early, with the
 * beforeinstallprompt event. It is kept here (outside React) so it is not missed before the
 * page has finished starting, and handed to the button when asked. They stop announcing it once
 * the app is installed on this device.
 */
let deferredPrompt: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // our button asks, not the browser's own banner
    deferredPrompt = event as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The button is always offered (PWA-13), so anyone can install the app again:
 *  - 'prompt': Chrome or Edge can install it now, with their own dialog;
 *  - 'steps': a sheet with this device's steps: how to install, how to open it if it is
 *    already installed, and how to remove it and install it again. Inside the installed app
 *    the button reads "Reinstall app".
 */
type InstallState =
  | { kind: 'hidden' }
  | { kind: 'prompt' }
  | { kind: 'steps'; platform: Platform; inApp: boolean };

let lastState: InstallState = { kind: 'hidden' };
function installState(): InstallState {
  const inApp = isInstalledApp();
  const next: InstallState =
    deferredPrompt && !inApp ? { kind: 'prompt' } : { kind: 'steps', platform: platform(), inApp };
  // The same object while nothing changed (React compares snapshots by identity).
  if (JSON.stringify(next) !== JSON.stringify(lastState)) lastState = next;
  return lastState;
}
const HIDDEN: InstallState = { kind: 'hidden' };

/** "Install app" (inside the installed app: "Reinstall app") in the sidebar. */
export function InstallAppButton() {
  const state = useSyncExternalStore(subscribe, installState, () => HIDDEN);
  const [stepsOpen, setStepsOpen] = useState(false);
  if (state.kind === 'hidden') return null;
  const inApp = state.kind === 'steps' && state.inApp;

  const button = (
    <button
      type="button"
      data-testid="install-app"
      onClick={async () => {
        if (state.kind === 'steps') {
          setStepsOpen(true);
          return;
        }
        const prompt = deferredPrompt;
        if (!prompt) return;
        deferredPrompt = null; // a prompt can be shown once
        notify();
        await prompt.prompt();
        await prompt.userChoice.catch(() => null);
      }}
      className="flex h-11 w-full items-center gap-2.5 rounded-md px-2 text-[13px] text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-zinc-900 lg:h-8"
    >
      {inApp ? (
        <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
      ) : (
        <Download className="size-4 shrink-0" aria-hidden="true" />
      )}
      {inApp ? 'Reinstall app' : 'Install app'}
    </button>
  );
  if (state.kind !== 'steps') return button;
  return (
    <>
      {button}
      <InstallSteps
        open={stepsOpen}
        onOpenChange={setStepsOpen}
        platform={state.platform}
        inApp={state.inApp}
      />
    </>
  );
}

type Step = { icon: ReactNode; text: ReactNode };
type Sheet = { title: string; intro: ReactNode; steps: Step[]; note?: ReactNode };

const ICON = {
  share: <Share className="size-5" aria-hidden="true" />,
  add: <SquarePlus className="size-5" aria-hidden="true" />,
  download: <Download className="size-5" aria-hidden="true" />,
  remove: <X className="size-5" aria-hidden="true" />,
  app: <span className="text-[10px] font-bold">SAI</span>,
};

/** What the sheet says, for each device, in a browser tab and inside the installed app. */
function sheetFor(where: Platform, inApp: boolean): Sheet {
  const ios: Step[] = [
    {
      icon: ICON.share,
      text: (
        <>
          In <strong>Safari</strong>, tap <strong>Share</strong>: the square with an arrow, in
          Safari&apos;s bar (on newer iPhones it is under the <strong>•••</strong> button).
        </>
      ),
    },
    {
      icon: ICON.add,
      text: (
        <>
          Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
        </>
      ),
    },
    {
      icon: ICON.app,
      text: (
        <>
          Open <strong>SAI</strong> from your Home Screen and sign in once.
        </>
      ),
    },
  ];
  const macSafari: Step[] = [
    {
      icon: ICON.share,
      text: (
        <>
          In Safari&apos;s menu bar, choose <strong>File › Add to Dock</strong> (or Share, then{' '}
          <strong>Add to Dock</strong>).
        </>
      ),
    },
    {
      icon: ICON.app,
      text: (
        <>
          Open <strong>SAI Console</strong> from the Dock and sign in once.
        </>
      ),
    },
  ];
  const chromeInstall: Step = {
    icon: ICON.download,
    text: (
      <>
        Click the <strong>install icon</strong> at the right of the address bar, or open the
        browser&apos;s <strong>⋮</strong> / <strong>…</strong> menu and choose{' '}
        <strong>Install SAI Console</strong> (Chrome: under <strong>Cast, save and share</strong>;
        Edge: under <strong>Apps</strong>).
      </>
    ),
  };
  const androidInstall: Step = {
    icon: ICON.download,
    text: (
      <>
        In <strong>Chrome</strong>, tap <strong>⋮</strong> (top right), then{' '}
        <strong>Install app</strong> or <strong>Add to Home screen</strong>.
      </>
    ),
  };

  if (inApp) {
    // Inside the installed app: remove it, then install it again from the browser.
    const remove: Record<Platform, Step> = {
      ios: {
        icon: ICON.remove,
        text: (
          <>
            On your Home Screen, press and hold <strong>SAI</strong>, tap{' '}
            <strong>Remove App</strong> (or <strong>Delete Bookmark</strong>), then confirm.
          </>
        ),
      },
      'mac-safari': {
        icon: ICON.remove,
        text: (
          <>
            Quit SAI Console, then in Finder open <strong>Applications</strong> and drag{' '}
            <strong>SAI Console</strong> to the Trash.
          </>
        ),
      },
      android: {
        icon: ICON.remove,
        text: (
          <>
            On your home screen, press and hold <strong>SAI</strong>, then tap{' '}
            <strong>Uninstall</strong> (or <strong>Remove</strong>).
          </>
        ),
      },
      firefox: { icon: ICON.remove, text: <>Remove SAI from your apps.</> },
      desktop: {
        icon: ICON.remove,
        text: (
          <>
            In this window, click <strong>⋮</strong> or <strong>…</strong> (top right), then{' '}
            <strong>Uninstall SAI Console</strong>.
          </>
        ),
      },
    };
    const again: Record<Platform, Step[]> = {
      ios,
      'mac-safari': macSafari,
      android: [
        {
          icon: ICON.app,
          text: (
            <>
              Open the console in <strong>Chrome</strong>, sign in, then tap ☰ and{' '}
              <strong>Install app</strong>.
            </>
          ),
        },
      ],
      firefox: [],
      desktop: [
        {
          icon: ICON.app,
          text: (
            <>
              Open the console in <strong>Chrome</strong> or <strong>Edge</strong>, sign in, and
              click <strong>Install app</strong> in the sidebar.
            </>
          ),
        },
      ],
    };
    return {
      title: 'Reinstall the app',
      intro: (
        <>
          The app is already installed here. To install it again (for example to get a new icon),
          remove it first, then add it again:
        </>
      ),
      steps: [remove[where], ...again[where]],
      note: <>Nothing is lost: your work is kept online. You only sign in again.</>,
    };
  }

  switch (where) {
    case 'ios':
      return {
        title: 'Install SAI on this device',
        intro: <>It opens full-screen from its own icon, like an app. Same console, same sign-in.</>,
        steps: ios,
        note: (
          <>
            No Share button? Open this page in Safari first. Already on your Home Screen? To add it
            again, press and hold <strong>SAI</strong> there, remove it, then do these steps.
          </>
        ),
      };
    case 'mac-safari':
      return {
        title: 'Install SAI on this Mac',
        intro: <>It opens in its own window from the Dock, like an app. Same console, same sign-in.</>,
        steps: macSafari,
        note: (
          <>
            Already installed? To add it again, drag <strong>SAI Console</strong> from Applications
            to the Trash first.
          </>
        ),
      };
    case 'android':
      return {
        title: 'Install SAI on this phone',
        intro: <>It opens full-screen from its own icon, like an app. Same console, same sign-in.</>,
        steps: [
          androidInstall,
          {
            icon: ICON.app,
            text: (
              <>
                No install option? It is already installed: open <strong>SAI</strong> from your
                home screen. To install it again, press and hold that icon, tap{' '}
                <strong>Uninstall</strong>, reload this page and come back here.
              </>
            ),
          },
        ],
      };
    case 'firefox':
      return {
        title: 'Install SAI as an app',
        intro: <>Firefox cannot install web apps.</>,
        steps: [
          {
            icon: ICON.app,
            text: (
              <>
                Open the console in <strong>Chrome</strong> or <strong>Edge</strong> (or Safari on
                a Mac, iPhone or iPad) and use <strong>Install app</strong> there.
              </>
            ),
          },
        ],
      };
    default:
      return {
        title: 'Install SAI on this computer',
        intro: <>It opens in its own window, like an app. Same console, same sign-in.</>,
        steps: [
          chromeInstall,
          {
            icon: ICON.app,
            text: (
              <>
                No install option? It is already installed on this computer: open{' '}
                <strong>SAI Console</strong> from the Dock, Launchpad or Start menu (or click{' '}
                <strong>Open in app</strong> in the address bar).
              </>
            ),
          },
          {
            icon: ICON.remove,
            text: (
              <>
                To install it again: in the app&apos;s window click <strong>⋮</strong> or{' '}
                <strong>…</strong>, then <strong>Uninstall SAI Console</strong>. Reload this page and
                click <strong>Install app</strong>.
              </>
            ),
          },
        ],
      };
  }
}

/** The install (or reinstall) steps for this device, as a sheet. */
export function InstallSteps({
  open,
  onOpenChange,
  platform: where,
  inApp = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  platform: Platform;
  inApp?: boolean;
}) {
  const sheet = sheetFor(where, inApp);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-zinc-950/40" />
        <Dialog.Content
          aria-describedby="install-steps-help"
          data-testid="install-steps"
          className="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[calc(100dvh-var(--safe-top)-1rem)] w-full max-w-md overflow-y-auto rounded-t-2xl border border-zinc-200 bg-white px-5 pt-5 pb-[calc(1.25rem+var(--safe-bottom))] shadow-2xl focus:outline-none sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:pb-5"
        >
          <div className="flex items-start justify-between gap-2">
            <Dialog.Title className="text-base font-semibold text-zinc-900">{sheet.title}</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="-mt-2 -mr-2 flex size-11 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <p id="install-steps-help" className="mt-1 text-sm text-zinc-600">
            {sheet.intro}
          </p>
          <ol className="mt-4 space-y-3">
            {sheet.steps.map((step, index) => (
              <li key={index} className="flex items-center gap-3 text-sm text-zinc-800">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-700">
                  {step.icon}
                </span>
                <span>{step.text}</span>
              </li>
            ))}
          </ol>
          {sheet.note ? <p className="mt-4 text-xs text-zinc-500">{sheet.note}</p> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ---------------------------------------------------------------- service worker and updates

/**
 * Registers the service worker, checks for new versions, and keeps other sites out of the
 * installed app. `version` is this page's build; `checkUrl` answers with the deployed one.
 */
export function AppRuntime({ version, enabled }: { version: string; enabled: boolean }) {
  const [newVersion, setNewVersion] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  // The service worker. Production builds only: in development every save changes the code.
  useEffect(() => {
    if (!enabled || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .register(workerUrl(version), { scope: WORKER_SCOPE, updateViaCache: 'none' })
      .catch(() => {
        // No worker (private browsing, an old browser): the console works the same without it.
      });
  }, [enabled, version]);

  // "A new version is available": asks the server which version is deployed, now and then and
  // whenever the app comes back to the screen. Never reloads by itself. During a deploy, old and
  // new servers answer side by side for a few minutes, so a different answer is only believed
  // once a second check, a little later, agrees.
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let confirm: number | undefined;
    let checking = false; // one check at a time (on start, a timer and a tab switch can coincide)
    const deployed = async () => {
      try {
        const response = await fetch('/api/version', { cache: 'no-store' });
        if (!response.ok) return null;
        return ((await response.json()) as { version?: string }).version ?? null;
      } catch {
        return null; // offline or the server restarting: try again later
      }
    };
    const check = async () => {
      if (document.visibilityState !== 'visible' || checking) return;
      checking = true;
      const first = await deployed();
      if (stopped || !first || first === version) {
        checking = false;
        return;
      }
      confirm = window.setTimeout(async () => {
        const second = await deployed();
        confirm = undefined;
        checking = false;
        if (!stopped && second === first) setNewVersion(second);
      }, UPDATE_CONFIRM_MS);
    };
    const timer = window.setInterval(check, UPDATE_CHECK_MS);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    void check();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.clearTimeout(confirm);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [enabled, version]);

  // Inside the installed app there is no address bar: a link to another site (Google Maps,
  // Authorize.net…) opens in the browser instead of replacing the console.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!isInstalledApp() || event.defaultPrevented || event.button !== 0) return;
      const link = (event.target as Element | null)?.closest?.(
        'a[href]',
      ) as HTMLAnchorElement | null;
      if (!link || link.target || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin === window.location.origin || !/^https?:$/.test(url.protocol)) return;
      event.preventDefault();
      window.open(url.href, '_blank', 'noopener,noreferrer');
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  const show = newVersion !== null && dismissed !== newVersion;
  // The live region is always there (empty when there is nothing to say), so screen readers
  // announce the message when it appears. (aria-live without role="status": pages have their
  // own status messages, and this one must not be mistaken for them.)
  return (
    <div aria-live="polite" aria-atomic="true" className="print:hidden">
      {show ? (
        <div
          data-testid="update-available"
          // Placed above the "Send feedback" button, which sits in the bottom corner.
          className="fixed inset-x-0 bottom-[calc(4.25rem+var(--safe-bottom))] z-[45] mx-auto flex w-[calc(100%-2rem)] max-w-md items-center gap-3 rounded-lg border border-zinc-200 bg-white py-2 pr-2 pl-4 text-sm text-zinc-800 shadow-lg"
        >
          <RefreshCw className="size-4 shrink-0 text-zinc-500" aria-hidden="true" />
          <span className="min-w-0 flex-1">A new version is available.</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-9 shrink-0 rounded-md bg-zinc-900 px-3 font-medium text-white hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
          >
            Refresh
          </button>
          <button
            type="button"
            aria-label="Not now"
            title="Not now"
            onClick={() => setDismissed(newVersion)}
            className="flex size-9 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
