import { expect, test } from '@playwright/test';

test.describe('public landing page', () => {
  test('shows the page, its real screenshots, and the call to action opens the app', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Learn one subject');
    await expect(page.getByRole('heading', { name: 'Good to know' })).toBeVisible();
    // Every screenshot loads (none is a broken image).
    await page.evaluate(() => {
      document.querySelectorAll('img').forEach((i) => (i.loading = 'eager'));
    });
    await expect
      .poll(() =>
        page.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0)),
      )
      .toBe(true);
    await page.getByRole('link', { name: 'Start learning' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    expect(new URL(page.url()).pathname).toBe('/app/');
  });

  test('old app links and the first landing address still land somewhere useful', async ({
    page,
  }) => {
    await page.goto('/#/progress');
    await expect(page).toHaveURL(/\/app\/#\/progress$/);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
    await page.goto('/welcome');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Learn one subject');
  });

  test('has no sideways scrolling on a phone and an FAQ answer opens by keyboard', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    const first = page.locator('.lp-faq summary').first();
    await first.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.lp-faq details').first()).toHaveAttribute('open', '');
  });
});
