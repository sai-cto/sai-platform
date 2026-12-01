/**
 * Draws the installed app's icons (public/pwa/*.png) from the SAI monogram in src/app/icon.svg:
 * white "SAI" on near-black (#18181b). Run after changing the monogram:  npm run pwa:icons
 *
 * Uses the Chromium that Playwright already has (no image library). The PNGs are committed, so
 * nothing runs at build time.
 *
 *   icon-192.png, icon-512.png   rounded square, for the browser and the install dialog
 *   icon-maskable-512.png        full square, lettering inside the central safe circle, so
 *                                Android can cut it to any shape (circle, squircle…)
 *   apple-touch-icon.png         180×180 full square: iPhone and iPad round the corners themselves
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const OUT = path.resolve(__dirname, '..', 'public', 'pwa');
const INK = '#18181b';

type Icon = { file: string; size: number; rounded: boolean; textScale: number };

const ICONS: Icon[] = [
  { file: 'icon-192.png', size: 192, rounded: true, textScale: 0.375 },
  { file: 'icon-512.png', size: 512, rounded: true, textScale: 0.375 },
  // The safe zone of a maskable icon is the central circle, 80% of the width.
  { file: 'icon-maskable-512.png', size: 512, rounded: false, textScale: 0.29 },
  { file: 'apple-touch-icon.png', size: 180, rounded: false, textScale: 0.34 },
];

function svg({ size, rounded, textScale }: Icon): string {
  const radius = rounded ? size * (7 / 32) : 0; // the same corner as src/app/icon.svg
  const fontSize = size * textScale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${radius}" fill="${INK}"/>
  <text x="50%" y="50%" dominant-baseline="central" text-anchor="middle"
        font-family="Arial, 'Liberation Sans', 'DejaVu Sans', Helvetica, sans-serif"
        font-size="${fontSize}" font-weight="700" letter-spacing="${-fontSize * 0.02}" fill="#fff">SAI</text>
</svg>`;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
  });
  try {
    for (const icon of ICONS) {
      const page = await browser.newPage({
        viewport: { width: icon.size, height: icon.size },
        deviceScaleFactor: 1,
      });
      await page.setContent(
        `<html><body style="margin:0;background:transparent">${svg(icon)}</body></html>`,
      );
      await page.locator('svg').screenshot({
        path: path.join(OUT, icon.file),
        omitBackground: icon.rounded, // rounded icons keep transparent corners
      });
      await page.close();
      console.log(`  wrote public/pwa/${icon.file}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
