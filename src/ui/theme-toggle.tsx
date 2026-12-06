'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import {
  THEME_COLORS,
  THEME_STORAGE_KEY,
  parseThemePreference,
  resolveTheme,
  type ThemePreference,
} from '@/core/theme';
import { cn } from './cn';

const DEVICE_DARK = '(prefers-color-scheme: dark)';

const CHOICES: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'Match device', Icon: Monitor },
];

export function readSaved(): ThemePreference {
  try {
    return parseThemePreference(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'light';
  }
}

// The saved choice as a tiny store, so every toggle on the page (and other tabs) stays in step.
const CHANGED = 'sai-theme-change';
function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** Shows the chosen theme now (public/theme-init.js does the same on the next page load). */
export function applyTheme(preference: ThemePreference): void {
  const theme = resolveTheme(preference, matchMedia(DEVICE_DARK).matches);
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
}

/**
 * Light / Dark / Match device, saved on this device (src/core/theme.ts). In the console's sidebar
 * and at the foot of every other page.
 */
export function ThemeToggle({ className }: { className?: string }) {
  // On the server nothing is shown as pressed (the page itself is already in the right theme:
  // theme-init.js ran before it was drawn); in the browser, the saved choice.
  const preference = useSyncExternalStore<ThemePreference | null>(subscribe, readSaved, () => null);

  // "Match device" follows the device when it switches (for example at sunset).
  useEffect(() => {
    if (preference !== 'system') return;
    const query = matchMedia(DEVICE_DARK);
    const onChange = () => applyTheme('system');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [preference]);

  function choose(next: ThemePreference) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage blocked (private browsing): the choice still applies until the page is left.
    }
    applyTheme(next);
    window.dispatchEvent(new Event(CHANGED));
  }

  return (
    <div
      role="radiogroup"
      aria-label="Appearance"
      data-testid="theme-toggle"
      className={cn('inline-flex rounded-md border border-zinc-200 bg-zinc-100 p-0.5 print:hidden', className)}
    >
      {CHOICES.map(({ value, label, Icon }) => {
        const selected = preference === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            title={label}
            data-testid={`theme-${value}`}
            onClick={() => choose(value)}
            className={cn(
              'flex h-9 flex-1 items-center justify-center rounded px-2.5 text-zinc-500 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-zinc-900 lg:h-7',
              selected && 'bg-white text-zinc-900 shadow-sm',
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
