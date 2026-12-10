import { expect, goInApp, signInUi, test } from './fixtures';

const SIZES = [
  { name: 'desktop', width: 1360, height: 900 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'mobile', width: 390, height: 844 },
];

for (const size of SIZES) {
  test.describe(`layout at ${size.name} (${size.width}px)`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('sign-in, MFA and the shell never overflow horizontally', async ({ page, staff }) => {
      await page.goto('/sign-in');
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
      const overflow = () =>
        page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(await overflow()).toBeLessThanOrEqual(0);

      await signInUi(page, await staff('editor'));
      expect(await overflow()).toBeLessThanOrEqual(0);
      await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

      const sidebar = page.locator('#sidebar');
      if (size.width >= 960) {
        await expect(sidebar).toBeVisible();
        const width = (await sidebar.boundingBox())?.width ?? 0;
        // 216px with labels from 1280, the 64px icon rail between 960 and 1279.
        expect(Math.round(width)).toBe(size.width >= 1280 ? 216 : 64);
      } else {
        await expect(sidebar).toBeHidden();
        await page.getByRole('button', { name: 'Open navigation' }).click();
        await expect(sidebar).toBeVisible();
        await expect(sidebar.getByRole('link', { name: 'Releases' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(sidebar).toBeHidden();
      }
    });
  });
}

test('the sidebar toggles between labelled and icon-only on desktop', async ({ page, staff }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await signInUi(page, await staff('editor'));
  const sidebar = page.locator('#sidebar');
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  expect(Math.round((await sidebar.boundingBox())?.width ?? 0)).toBe(64);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  expect(Math.round((await sidebar.boundingBox())?.width ?? 0)).toBe(216);
});

for (const [name, width, height] of [
  ['desktop', 1360, 900],
  ['tablet', 820, 1180],
  ['mobile', 390, 844],
] as const) {
  test(`authoring list and workspace never overflow horizontally at ${name} (${width}px)`, async ({
    page,
    staff,
  }) => {
    await page.setViewportSize({ width, height });
    await signInUi(page, await staff('author'));
    await goInApp(page, '/studio/authoring');
    await page.getByRole('button', { name: 'New draft from a version' }).click();
    await page.getByLabel('Why this draft?').fill('responsive check draft');
    await page.getByRole('button', { name: 'Create draft' }).click();
    await page.getByRole('region', { name: 'Editor' }).waitFor();
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow(), 'workspace overflows').toBeLessThanOrEqual(0);
    await goInApp(page, '/studio/authoring');
    await expect(page.getByRole('heading', { name: 'Authoring' })).toBeVisible();
    expect(await overflow(), 'list overflows').toBeLessThanOrEqual(0);
  });
}
