/** Every business has a registered module: a real staff portal, or a clean "not built yet" page. */
import { expect, test } from '@playwright/test';
import { SEED, asOwner, businessCount, loginAs } from './helpers';

test('every business shows its module in the App tab', async ({ page }) => {
  const businesses = await asOwner((sql) => sql<{ slug: string; name: string }[]>`select slug, name from businesses order by sort_order`);
  expect(businesses.length).toBeGreaterThan(0);
  await loginAs(page, SEED.superAdmin);
  for (const b of businesses) {
    await page.goto(`/console/${b.slug}/live/app`);
    // A module that is not built yet shows its placeholder; a built one shows its own sections.
    const placeholder = page.getByRole('heading', { name: b.name, level: 1 });
    const sections = page.getByRole('navigation', { name: 'App sections' });
    await expect(placeholder.or(sections)).toBeVisible();
    await expect(page.getByText('No app yet')).toHaveCount(0);
  }
});

test('unknown portal paths are "not found"; Real Estate opens on its dashboard in test mode', async ({ page }) => {
  // (Hired Hands left the pending list in Phase 5, Real Estate when its first build was asked for:
  // docs/real-estate/DECISIONS.md RE-2. Their portals are tested in hhmc.spec.ts and sare.spec.ts.)
  await loginAs(page, SEED.hhmcAdmin);
  expect((await page.request.get('/console/hhmc/live/app/moves')).status()).toBe(404);
  expect((await page.request.get('/console/hhmc/live/app/anything/else')).status()).toBe(404);

  await loginAs(page, SEED.sareAdmin);
  await page.goto('/console/sare/sandbox/app');
  await expect(page.getByTestId('sandbox-banner')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'App sections' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Real Estate', level: 1 })).toBeVisible();
  expect((await page.request.get('/console/sare/live/app/anything/else')).status()).toBe(404);
});

test('the module registry and system health show every business as registered', async ({ page }) => {
  const count = await businessCount();
  await loginAs(page, SEED.tech);
  await page.goto('/console/platform/modules');
  await expect(page.getByText(`${count} modules registered`)).toBeVisible();
  // In the page itself: the framework keeps an empty alert of its own outside it, for screen readers.
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'Not registered' })).toHaveCount(0);
  await page.goto('/console/platform/health');
  await expect(page.getByText('Everything checked is working.')).toBeVisible();
  await expect(page.getByText(`${count} of ${count}`)).toBeVisible();
});

test('switching a staff portal off hides the app; switching it on brings it back', async ({ page }) => {
  await loginAs(page, SEED.tech);
  await page.goto('/console/brm/settings');
  const staffRow = page.getByRole('listitem').filter({ hasText: 'Staff portal' });
  await staffRow.getByRole('button', { name: 'Turn off' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(staffRow.getByText('Off', { exact: true })).toBeVisible();
  await page.goto('/console/brm/live/app');
  await expect(page.getByText('Staff portal is switched off')).toBeVisible();
  await page.goto('/console/brm/settings');
  await staffRow.getByRole('button', { name: 'Turn on' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Turn on' }).click();
  await expect(staffRow.getByText('On', { exact: true })).toBeVisible();
  // Customer and field portals are not built, so there is nothing to switch.
  await expect(page.getByRole('listitem').filter({ hasText: 'Customer portal' }).getByText('Not built')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Customer portal' }).getByRole('button')).toHaveCount(0);
});
