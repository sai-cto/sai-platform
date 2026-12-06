/*
 * Applies the person's light / dark choice before the page is drawn, so a dark page never flashes
 * white. Loaded from <head> by src/app/layout.tsx. Same rules as src/core/theme.ts (kept in step
 * by tests/integration/theme.test.ts). Light when nothing is saved or storage is blocked.
 */
(function () {
  var pref = 'light';
  try {
    var saved = localStorage.getItem('sai-theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') pref = saved;
  } catch {
    pref = 'light';
  }
  var dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  var theme = dark ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.style.colorScheme = theme;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#0a0a0a' : '#ffffff';
})();
