'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { THEME_COLORS, themeCookie, themeFromCookieString, type ThemePreference } from '@/core/theme';
import { cn } from './cn';

const CHOICES: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'Match device', Icon: Monitor },
];

// The saved choice as a tiny store, so every switch on the page stays in step.
const CHANGED = 'sai-theme-change';
function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  return () => window.removeEventListener(CHANGED, onChange);
}
const readSaved = () => themeFromCookieString(document.cookie);

/** Shows the choice now; the server draws later pages in it from the cookie (src/core/theme.ts). */
function choose(preference: ThemePreference): void {
  document.cookie = themeCookie(preference, location.protocol === 'https:');
  document.documentElement.setAttribute('data-theme', preference);
  const dark = preference === 'dark' || (preference === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.removeAttribute('media');
    meta.content = dark ? THEME_COLORS.dark : THEME_COLORS.light;
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Light / Dark / Match device. In the console's sidebar and at the foot of every other page. */
export function ThemeToggle({ className }: { className?: string }) {
  // The server marks nothing as pressed; the browser shows the saved choice.
  const preference = useSyncExternalStore<ThemePreference | null>(subscribe, readSaved, () => null);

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
