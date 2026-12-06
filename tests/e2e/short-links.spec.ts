/**
 * Customer links that do not work (mistyped, wrong code, expired, never real) show one friendly
 * page that says nothing about why or whose link it was. Short-link resolution, old-link
 * redirects and the customer-only host are proven in tests/integration/short-links.test.ts.
 */
import { expect, test } from '@playwright/test';

for (const path of ['/e/1042-k7Qp9xRm2a', '/i/2210-m3Tz8aQw4e', '/e/not-a-link', '/l/not-a-real-token', '/e/1042-k7Qp9xRm2a/file/signed-copy.html']) {
  test(`a link that does not work: ${path}`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    if (path.includes('/file/')) {
      await expect(page.locator('body')).toContainText('This link isn’t working');
      return;
    }
    await expect(page.getByTestId('link-not-found')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'This link isn’t working' })).toBeVisible();
    await expect(page.getByText(/console|sign in/i)).toHaveCount(0);
  });
}
