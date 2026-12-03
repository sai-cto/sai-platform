/**
 * The Live / Test mode switch keeps you where you are: the same section of the app, with its
 * filters; a record's own page goes to its section's list (the record is in one mode only).
 */
import { expect, test } from '@playwright/test';
import { SEED, asOwner, loginAs } from './helpers';

const LIVE = '/console/hhmc/live/app';
const TEST = '/console/hhmc/sandbox/app';

test('switching between Live and Test mode stays on the same section', async ({ page }) => {
  await loginAs(page, SEED.hhmcAdmin);
  const modeSwitch = page.getByRole('group', { name: 'Data mode' });

  await page.goto(`${LIVE}/schedule?view=day&date=2026-12-15`);
  await modeSwitch.getByRole('link', { name: 'Test mode' }).click();
  await expect(page).toHaveURL(`${TEST}/schedule?view=day&date=2026-12-15`);
  await modeSwitch.getByRole('link', { name: 'Live' }).click();
  await expect(page).toHaveURL(`${LIVE}/schedule?view=day&date=2026-12-15`);

  await page.goto(`${LIVE}/leads`);
  await modeSwitch.getByRole('link', { name: 'Test mode' }).click();
  await expect(page).toHaveURL(`${TEST}/leads`);

  // A work request exists in one mode only: its list in the other.
  const jobId = await asOwner(
    async (sql) =>
      (
        await sql`select j.id from hhmc_jobs j join businesses b on b.id = j.business_id
          where b.slug = 'hhmc' and j.environment = 'live' and j.archived_at is null limit 1`
      )[0].id as string,
  );
  await page.goto(`${LIVE}/jobs/${jobId}`);
  await modeSwitch.getByRole('link', { name: 'Test mode' }).click();
  await expect(page).toHaveURL(`${TEST}/jobs`);

  // The dashboard stays the dashboard.
  await page.goto(LIVE);
  await modeSwitch.getByRole('link', { name: 'Test mode' }).click();
  await expect(page).toHaveURL(TEST);
});
