/**
 * LIGHT / DARK MODE. Each person picks Light, Dark or "Match device" on their own device (saved in
 * the browser, not on the account, so a shared crew iPad and a manager's laptop can differ).
 * Light is the default, so nobody's screen changes until they choose.
 *
 * public/theme-init.js applies the saved choice before the page is drawn (the site's security
 * policy allows no inline scripts, so it is a file); it repeats the small rules below in plain
 * JavaScript and tests/integration/theme.test.ts checks the two agree. The colours themselves are
 * in src/app/theme-dark.css.
 */

export type ThemePreference = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'sai-theme';
export const THEME_PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system'];

/** The browser and installed-app bar colour for each theme (the page background). */
export const THEME_COLORS: Record<Theme, string> = { light: '#ffffff', dark: '#0a0a0a' };

export function parseThemePreference(value: unknown): ThemePreference {
  return THEME_PREFERENCES.includes(value as ThemePreference) ? (value as ThemePreference) : 'light';
}

export function resolveTheme(preference: ThemePreference, deviceIsDark: boolean): Theme {
  if (preference === 'system') return deviceIsDark ? 'dark' : 'light';
  return preference;
}
