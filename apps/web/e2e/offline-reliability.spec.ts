import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readEvidence } from './helpers';

/**
 * L8 offline reliability against the real API and, where a service worker matters, the production build. These cover
 * what unit tests cannot: real IndexedDB in Chromium and WebKit, real reloads, and a real service-worker update.
 */
const BUILD = 'http://localhost:4176';
const SW = fileURLToPath(new URL('../dist/e2e/sw.js', import.meta.url));

async function home(page: Page, url = '/app/#/') {
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
    timeout: 30_000,
  });
}

/** Answers one practice question and returns to the dashboard, where the sync notices are shown. */
async function practiseOne(page: Page) {
  await page.goto(page.url().replace(/#.*$/, '#/practise/QE2'));
  await page.getByRole('button', { name: 'Start session' }).click();
  // A person takes a moment to read; the server ignores implausibly fast answers.
  await page.waitForTimeout(700);
  const radio = page.locator('main').getByRole('radio').first();
  if (await radio.count()) await radio.check({ force: true });
  else await page.locator('main input[type="text"]').first().fill('3');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.getByRole('status').first()).toBeVisible();
  await page.evaluate(() => (window.location.hash = '#/'));
}

test('a temporary server failure is retried automatically and the answer is saved once', async ({
  page,
}) => {
  await home(page);
  let failures = 0;
  const statuses: number[] = [];
  await page.route('**/v1/evidence', async (route) => {
    if (failures < 1) {
      failures += 1;
      statuses.push(503);
      await route.fulfill({ status: 503, body: '{"error":"unavailable"}' });
      return;
    }
    const res = await route.fetch();
    statuses.push(res.status());
    await route.fulfill({ response: res });
  });
  await practiseOne(page);
  await expect(page.getByText(/trying again automatically/)).toBeVisible();
  // No reconnect and no new answer: the scheduled retry delivers it.
  await expect(page.getByText(/waiting to sync/)).toHaveCount(0, { timeout: 15_000 });
  expect(statuses).toEqual([503, 200]);
  const rows = await readEvidence(page);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ synced: 1 });
  expect(rows[0]?.rejectedReason).toBeUndefined();
});

test.describe('installed app', () => {
  test.use({ baseURL: BUILD });

  test('an answer made offline survives a reload and syncs exactly once on reconnect', async ({
    page,
    context,
  }) => {
    await home(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await context.setOffline(true);
    await practiseOne(page);
    await expect(page.getByText(/waiting to sync/).first()).toBeVisible();
    await expect.poll(async () => (await readEvidence(page)).length).toBe(1);

    // Reload with no network: the answer is still queued, and still not shown as synced.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/waiting to sync/).first()).toBeVisible();
    expect((await readEvidence(page))[0]).toMatchObject({ synced: 0 });

    const accepted: string[] = [];
    page.on('response', async (res) => {
      if (!res.url().endsWith('/v1/evidence') || res.request().method() !== 'POST') return;
      const body = (await res.json().catch(() => ({ results: [] }))) as {
        results: { evidenceId: string; status: string }[];
      };
      for (const r of body.results) if (r.status === 'accepted') accepted.push(r.evidenceId);
    });
    await context.setOffline(false);
    await expect(page.getByText(/waiting to sync/)).toHaveCount(0, { timeout: 30_000 });
    // A second reload and sync must not send it again as new.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 20_000,
    });
    const rows = await readEvidence(page);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ synced: 1 });
    expect(accepted).toEqual([rows[0]?.evidenceId]);
  });

  test('a new version waits for the learner, keeps queued answers, and then takes over', async ({
    page,
    context,
  }) => {
    const original = readFileSync(SW, 'utf8');
    try {
      await home(page);
      await page.evaluate(() => navigator.serviceWorker.ready);
      // A returning visit: the page is controlled by the installed version, as an installed app is.
      await page.reload();
      await expect
        .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
        .toBe(true);
      await context.setOffline(true);
      await practiseOne(page);
      await expect.poll(async () => (await readEvidence(page)).length).toBe(1);
      await context.setOffline(false);
      // Hold the answer back so it is still queued when the update applies, where the browser lets a test do that.
      await page.route('**/v1/evidence', (route) => route.abort('internetdisconnected'));

      // Publish a new build of the service worker, and let the open app notice it.
      appendFileSync(SW, `\n// e2e update ${Date.now()}\n`);
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
      });
      const banner = page.getByTestId('update-ready');
      await expect(banner).toBeVisible({ timeout: 20_000 });
      // It waits: the old version still controls the page until the learner chooses.
      expect(
        await page.evaluate(
          async () => !!(await navigator.serviceWorker.getRegistration())?.waiting,
        ),
      ).toBe(true);

      await Promise.all([
        page.waitForEvent('load', { timeout: 20_000 }),
        banner.getByRole('button', { name: 'Update now' }).click(),
      ]);
      await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByTestId('update-ready')).toHaveCount(0);
      expect(
        await page.evaluate(
          async () => !!(await navigator.serviceWorker.getRegistration())?.waiting,
        ),
      ).toBe(false);
      // The answer is kept through the update. (Playwright cannot hold back requests a controlling service worker
      // passes on in WebKit, so it may already have been delivered; it is never lost or duplicated either way.)
      const rows = await readEvidence(page);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.rejectedReason).toBeUndefined();

      // Once the network is back, the answer kept through the update is delivered.
      await page.unroute('**/v1/evidence');
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect
        .poll(async () => (await readEvidence(page))[0]?.synced, { timeout: 30_000 })
        .toBe(1);
    } finally {
      writeFileSync(SW, original);
    }
  });
});
