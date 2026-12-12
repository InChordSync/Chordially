import { expect, test } from '@playwright/test';
import { examSaved } from './helpers';

/**
 * The production build with its service worker, served as a visitor would get it. Once the app has loaded online, the
 * browser has no network at all: a reload must still open the app from the service worker's cache and the device's
 * own database, and an exam in progress must come back as it was.
 */
const BUILD = 'http://localhost:4176';
test.use({ baseURL: BUILD });

test('offline: reloading the installed app opens it, and an exam in progress is recovered', async ({
  page,
  context,
}) => {
  await page.goto('/app/#/');
  await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
    timeout: 30_000,
  });
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The shell and its scripts are in the service worker's cache, and no learner data is.
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys())
      for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname);
    return urls;
  });
  expect(cached.some((u) => u.endsWith('.js'))).toBe(true);
  expect(cached.some((u) => u.startsWith('/v1/'))).toBe(false);

  await page.goto('/app/#/exam');
  await page.getByRole('button', { name: 'Start mock paper' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.getByRole('radio').first().check({ force: true });
  await page.getByRole('button', { name: /Next/ }).click();
  await expect(page.locator('.q-meta')).toContainText('Question 2 of');
  await examSaved(page, 1);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('timer')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.q-meta')).toContainText('Question 2 of');
  await page.getByRole('button', { name: /Previous/ }).click();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(1);

  // A cold start offline, from the home screen, still opens the app.
  await page.goto('/app/#/');
  await expect(page.getByRole('region', { name: 'Resume your exam' })).toBeVisible({
    timeout: 20_000,
  });
  await context.setOffline(false);
});
