/**
 * LIGHT / DARK MODE. Each person picks Light, Dark or "Match device" on their own device. The
 * choice is a cookie (not on the account, so a shared crew iPad and a manager's laptop can
 * differ), which the server reads to draw every page in the right theme from the start: no
 * script, no white flash. "Match device" is plain CSS (prefers-color-scheme), so it also follows
 * the device when it switches. Light is the default, so nobody's screen changes until they choose.
 * The colours are in src/app/theme-dark.css.
 */

export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_COOKIE = 'sai-theme';
export const THEME_PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system'];
/** A year; the cookie is renewed whenever the choice changes. */
export const THEME_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** The browser and installed-app bar colour for each theme (the page background). */
export const THEME_COLORS = { light: '#ffffff', dark: '#0a0a0a' } as const;

export function parseThemePreference(value: unknown): ThemePreference {
  return THEME_PREFERENCES.includes(value as ThemePreference) ? (value as ThemePreference) : 'light';
}

/** The saved choice from a Cookie header or document.cookie string. */
export function themeFromCookieString(cookies: string): ThemePreference {
  for (const part of cookies.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === THEME_COOKIE) return parseThemePreference(rest.join('='));
  }
  return 'light';
}

/** The Set-Cookie value for a choice: whole site, a year, not sent to other sites. */
export function themeCookie(preference: ThemePreference, secure: boolean): string {
  return `${THEME_COOKIE}=${preference}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** The browser bar colour(s) for a choice; "Match device" lets the browser pick by its setting. */
export function themeColorFor(preference: ThemePreference): string | { media: string; color: string }[] {
  if (preference === 'dark') return THEME_COLORS.dark;
  if (preference === 'light') return THEME_COLORS.light;
  return [
    { media: '(prefers-color-scheme: light)', color: THEME_COLORS.light },
    { media: '(prefers-color-scheme: dark)', color: THEME_COLORS.dark },
  ];
}
