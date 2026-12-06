/**
 * Light / dark mode (src/core/theme.ts, src/app/theme-dark.css). Each person picks Light, Dark or
 * "Match device" on their own device (a cookie the server reads); Light is the default.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEME_COLORS, parseThemePreference, themeColorFor, themeCookie, themeFromCookieString } from '@/core/theme';

describe('the saved choice', () => {
  it('reads the three choices and falls back to light for anything else', () => {
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('system')).toBe('system');
    for (const value of [null, undefined, '', 'DARK', 'blue', '{"x":1}']) expect(parseThemePreference(value)).toBe('light');
  });

  it('finds it among the other cookies, and is light when it is missing or unknown', () => {
    expect(themeFromCookieString('sai_session=abc; sai-theme=dark; other=1')).toBe('dark');
    expect(themeFromCookieString('sai-theme=system')).toBe('system');
    expect(themeFromCookieString('sai_session=abc')).toBe('light');
    expect(themeFromCookieString('')).toBe('light');
    expect(themeFromCookieString('sai-theme=<script>')).toBe('light');
    expect(themeFromCookieString('not-sai-theme=dark')).toBe('light');
  });

  it('is saved for the whole site for a year, never sent to other sites, and secure on https', () => {
    expect(themeCookie('dark', true)).toBe('sai-theme=dark; Path=/; Max-Age=31536000; SameSite=Lax; Secure');
    expect(themeCookie('light', false)).toBe('sai-theme=light; Path=/; Max-Age=31536000; SameSite=Lax');
    // What is written is read back as the same choice.
    for (const pref of ['light', 'dark', 'system'] as const) expect(themeFromCookieString(themeCookie(pref, true).split(';')[0])).toBe(pref);
  });

  it('colours the browser and app bar to match', () => {
    expect(themeColorFor('light')).toBe(THEME_COLORS.light);
    expect(themeColorFor('dark')).toBe(THEME_COLORS.dark);
    expect(themeColorFor('system')).toEqual([
      { media: '(prefers-color-scheme: light)', color: THEME_COLORS.light },
      { media: '(prefers-color-scheme: dark)', color: THEME_COLORS.dark },
    ]);
  });
});

describe('the dark palette (src/app/theme-dark.css)', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/theme-dark.css'), 'utf8');

  it('applies on screen only, for Dark and for Match device on a dark device, so printing stays light', () => {
    expect(css).toMatch(/@media screen\s*{\s*html\[data-theme='dark'\]/);
    expect(css).toMatch(/@media screen and \(prefers-color-scheme: dark\)\s*{\s*html\[data-theme='system'\]/);
    expect(css).not.toMatch(/html\[data-theme='light'\]/);
  });

  it('turns white surfaces dark and flips every grey shade, the same way in both cases', () => {
    const [dark, system] = css.split("html[data-theme='system']");
    for (const block of [dark, system]) {
      expect(block).toContain('--color-white:');
      for (const grey of ['zinc', 'neutral', 'gray', 'slate', 'stone'])
        for (const step of [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]) expect(block).toContain(`--color-${grey}-${step}:`);
    }
  });

  it('keeps white text white on coloured buttons', () => {
    const globals = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(globals).toMatch(/@utility text-on-accent\s*{\s*color:\s*#fff;?\s*}/);
  });
});
