/**
 * Light / dark mode (src/core/theme.ts, public/theme-init.js, src/app/theme-dark.css).
 * Each person picks Light, Dark or "Match device" on their own device; Light is the default.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { THEME_COLORS, THEME_STORAGE_KEY, parseThemePreference, resolveTheme } from '@/core/theme';

describe('the saved choice', () => {
  it('reads the three choices and falls back to light for anything else', () => {
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('system')).toBe('system');
    for (const value of [null, undefined, '', 'DARK', 'blue', '{"x":1}']) expect(parseThemePreference(value)).toBe('light');
  });

  it('turns the choice into the theme shown', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

/** Runs public/theme-init.js the way the browser does, before the page is drawn. */
function runInit(saved: string | null, deviceDark: boolean, opts: { storageThrows?: boolean } = {}) {
  const attrs: Record<string, string> = {};
  const meta = { content: THEME_COLORS.light };
  const document = {
    documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v), style: {} as Record<string, string> },
    querySelector: (sel: string) => (sel === 'meta[name="theme-color"]' ? meta : null),
  };
  const localStorage = {
    getItem: (key: string) => {
      if (opts.storageThrows) throw new Error('blocked');
      return key === THEME_STORAGE_KEY ? saved : null;
    },
  };
  const matchMedia = (q: string) => ({ matches: q === '(prefers-color-scheme: dark)' && deviceDark });
  const code = readFileSync(join(process.cwd(), 'public/theme-init.js'), 'utf8');
  runInNewContext(code, { document, localStorage, matchMedia, window: {} });
  return { theme: attrs['data-theme'], meta: meta.content, scheme: document.documentElement.style.colorScheme };
}

describe('before the page is drawn (public/theme-init.js)', () => {
  it('shows the saved choice', () => {
    expect(runInit('dark', false)).toEqual({ theme: 'dark', meta: THEME_COLORS.dark, scheme: 'dark' });
    expect(runInit('light', true)).toEqual({ theme: 'light', meta: THEME_COLORS.light, scheme: 'light' });
  });

  it('follows the device when asked to', () => {
    expect(runInit('system', true).theme).toBe('dark');
    expect(runInit('system', false).theme).toBe('light');
  });

  it('is light when nothing is saved, the value is unknown, or storage is blocked', () => {
    expect(runInit(null, true).theme).toBe('light');
    expect(runInit('purple', true).theme).toBe('light');
    expect(runInit('dark', true, { storageThrows: true }).theme).toBe('light');
  });
});

describe('the dark palette (src/app/theme-dark.css)', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/theme-dark.css'), 'utf8');

  it('applies only on screen and only when dark is chosen, so printing stays light', () => {
    expect(css).toMatch(/@media screen\s*{\s*html\[data-theme='dark'\]/);
  });

  it('turns white surfaces dark and flips every grey shade', () => {
    expect(css).toContain('--color-white:');
    for (const grey of ['zinc', 'neutral', 'gray', 'slate', 'stone'])
      for (const step of [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]) expect(css).toContain(`--color-${grey}-${step}:`);
  });

  it('keeps white text white on coloured buttons', () => {
    const globals = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(globals).toMatch(/@utility text-on-accent\s*{\s*color:\s*#fff;?\s*}/);
  });
});
