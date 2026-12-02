/**
 * The console sidebar fits the screen at every common height (managers' feedback round 2: it
 * was cut off at the bottom). The sidebar is exactly as tall as the window, the nav scrolls
 * inside it, and the signed-in person and Sign out stay pinned at the bottom, also after the
 * page itself is scrolled. On a phone the same sidebar opens as a drawer.
 */
import { expect, test, type Page } from '@playwright/test';
import { SEED, loginAs } from './helpers';

const PAGE = '/console/hhmc/sandbox/app/jobs';

const SCREENS = [
  { name: '1440×900', width: 1440, height: 900 },
  { name: '13-inch MacBook 1280×800', width: 1280, height: 800 },
  { name: '1280×720', width: 1280, height: 720 },
  { name: 'short window 1280×600', width: 1280, height: 600 },
];

async function expectFooterPinned(page: Page, scope: string) {
  const footer = page.locator(`${scope} [data-testid="sidebar-footer"]`);
  await expect(footer).toBeVisible();
  await expect(footer.getByRole('button', { name: 'Sign out' })).toBeInViewport({ ratio: 1 });
  const box = await footer.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 0.5);
}

for (const screen of SCREENS) {
  test(`sidebar fits the screen at ${screen.name}`, async ({ page }) => {
    await page.setViewportSize({ width: screen.width, height: screen.height });
    await loginAs(page, SEED.superAdmin);
    await page.goto(PAGE);

    const aside = page.locator('aside');
    const box = await aside.boundingBox();
    expect(Math.round(box!.height)).toBe(screen.height);
    await expectFooterPinned(page, 'aside');

    // Every business can be reached: the nav scrolls inside the sidebar.
    const nav = aside.getByTestId('sidebar-nav');
    const last = nav.locator('[data-testid="nav-businesses"] a').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expectFooterPinned(page, 'aside');

    // Scrolling the page does not move the sidebar.
    await page.mouse.wheel(0, 3000);
    await expectFooterPinned(page, 'aside');
  });
}

test('sidebar drawer fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await loginAs(page, SEED.superAdmin);
  await page.goto(PAGE);
  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  await expect(drawer).toBeVisible();
  await expectFooterPinned(page, '[role="dialog"]');
  const last = drawer.locator('[data-testid="nav-businesses"] a').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});
