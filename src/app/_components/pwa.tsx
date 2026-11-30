'use client';

/**
 * The installable app, on the browser side. docs/pwa.md explains it all; in short:
 *
 *  - <AppRuntime>: registers the service worker (public/sw.js) for /console, shows "A new
 *    version is available" after a deploy, and, inside the installed app, opens links to other
 *    sites outside the app.
 *  - <InstallAppButton>: "Install app" in the sidebar. Chrome and Edge: the browser's own
 *    install dialog. iPhone, iPad and Safari on a Mac: a short sheet with the steps. Hidden
 *    when the app is already installed, or the browser cannot install it.
 *  - clearAppCaches(): run on sign-out and on the sign-in page.
 *
 * None of this touches data: the worker keeps static files only.
 */
import { Download, RefreshCw, Share, SquarePlus, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useState, useSyncExternalStore } from 'react';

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

type Platform = 'ios' | 'mac-safari' | 'other';

function platform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; a touch screen gives it away.
  const iPad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/.test(ua) || iPad) return 'ios';
  const safari =
    /Safari\//.test(ua) && !/Chrome\/|Chromium\/|CriOS|FxiOS|EdgiOS|Edg\/|OPR\//.test(ua);
  if (/Macintosh/.test(ua) && safari) return 'mac-safari';
  return 'other';
}

// ---------------------------------------------------------------- Chrome and Edge's install prompt

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

/**
 * Chrome and Edge announce "this site can be installed" once, early, with the
 * beforeinstallprompt event. It is kept here (outside React) so it is not missed before the
 * page has finished starting, and handed to the button when asked.
 */
let deferredPrompt: InstallPromptEvent | null = null;
let installed = false;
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
    installed = true;
    notify();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type InstallState =
  { kind: 'hidden' } | { kind: 'prompt' } | { kind: 'steps'; platform: 'ios' | 'mac-safari' };

let lastState: InstallState = { kind: 'hidden' };
function installState(): InstallState {
  let next: InstallState;
  if (installed || isInstalledApp()) next = { kind: 'hidden' };
  else if (deferredPrompt) next = { kind: 'prompt' };
  else {
    const p = platform();
    next = p === 'other' ? { kind: 'hidden' } : { kind: 'steps', platform: p };
  }
  // The same object while nothing changed (React compares snapshots by identity).
  if (JSON.stringify(next) !== JSON.stringify(lastState)) lastState = next;
  return lastState;
}
const HIDDEN: InstallState = { kind: 'hidden' };

/** "Install app" in the sidebar. Renders nothing where the app cannot be installed. */
export function InstallAppButton() {
  const state = useSyncExternalStore(subscribe, installState, () => HIDDEN);
  const [stepsOpen, setStepsOpen] = useState(false);
  if (state.kind === 'hidden') return null;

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
      <Download className="size-4 shrink-0" aria-hidden="true" />
      Install app
    </button>
  );
  if (state.kind !== 'steps') return button;
  return (
    <>
      {button}
      <InstallSteps open={stepsOpen} onOpenChange={setStepsOpen} platform={state.platform} />
    </>
  );
}

/** The steps for browsers without an install dialog: Safari on iPhone, iPad and Mac. */
export function InstallSteps({
  open,
  onOpenChange,
  platform: where,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  platform: 'ios' | 'mac-safari';
}) {
  const steps =
    where === 'ios'
      ? [
          {
            icon: <Share className="size-5" aria-hidden="true" />,
            text: (
              <>
                Tap <strong>Share</strong>: the square with an arrow, in Safari&apos;s bar (on newer
                iPhones it is under the <strong>•••</strong> button).
              </>
            ),
          },
          {
            icon: <SquarePlus className="size-5" aria-hidden="true" />,
            text: (
              <>
                Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
              </>
            ),
          },
          {
            icon: <span className="text-[10px] font-bold">SAI</span>,
            text: (
              <>
                Open <strong>SAI</strong> from your Home Screen and sign in once.
              </>
            ),
          },
        ]
      : [
          {
            icon: <Share className="size-5" aria-hidden="true" />,
            text: (
              <>
                In the menu bar, choose <strong>File › Add to Dock</strong> (or tap Share, then{' '}
                <strong>Add to Dock</strong>).
              </>
            ),
          },
          {
            icon: <span className="text-[10px] font-bold">SAI</span>,
            text: (
              <>
                Open <strong>SAI Console</strong> from the Dock and sign in once.
              </>
            ),
          },
        ];
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-zinc-950/40" />
        <Dialog.Content
          aria-describedby="install-steps-help"
          data-testid="install-steps"
          className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-md rounded-t-2xl border border-zinc-200 bg-white px-5 pt-5 pb-[calc(1.25rem+var(--safe-bottom))] shadow-2xl focus:outline-none sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:pb-5"
        >
          <div className="flex items-start justify-between gap-2">
            <Dialog.Title className="text-base font-semibold text-zinc-900">
              Install SAI on this {where === 'ios' ? 'device' : 'Mac'}
            </Dialog.Title>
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
            It opens full-screen from its own icon, like an app. Same console, same sign-in.
          </p>
          <ol className="mt-4 space-y-3">
            {steps.map((step, index) => (
              <li key={index} className="flex items-center gap-3 text-sm text-zinc-800">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-700">
                  {step.icon}
                </span>
                <span>{step.text}</span>
              </li>
            ))}
          </ol>
          {where === 'ios' ? (
            <p className="mt-4 text-xs text-zinc-500">
              No Share button? Open this page in Safari first.
            </p>
          ) : null}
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
  // Stripe…) opens in the browser instead of replacing the console.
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
