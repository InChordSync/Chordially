import { mkdirSync } from 'node:fs';
import { goInApp, signInUi, test } from './fixtures';

/** Captures the real screens for comparison with the approved prototype. Opt-in: STAFF_SHOTS=dir pnpm e2e visual. */
const dir = process.env['STAFF_SHOTS'];
test.skip(!dir, 'set STAFF_SHOTS to capture screenshots');

for (const [name, width, height] of [
  ['1360', 1360, 900],
  ['820', 820, 1180],
  ['390', 390, 844],
] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`screens at ${name} ${scheme}`, async ({ page, staff }) => {
      mkdirSync(dir as string, { recursive: true });
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/sign-in');
      await page.screenshot({ path: `${dir}/signin-${name}-${scheme}.png`, fullPage: true });
      const u = await staff('platform_admin', { subjectId: '*' });
      await signInUi(page, u);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `${dir}/studio-${name}-${scheme}.png`, fullPage: true });
      await goInApp(page, '/console');
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `${dir}/console-${name}-${scheme}.png`, fullPage: true });
      await signInUi(page, await staff('author'));
      await goInApp(page, '/studio/authoring');
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `${dir}/authoring-${name}-${scheme}.png`, fullPage: true });
      await page.getByRole('button', { name: 'New draft from a version' }).click();
      await page.getByLabel('Why this draft?').fill('screenshot draft');
      await page.getByRole('button', { name: 'Create draft' }).click();
      await page.getByRole('region', { name: 'Editor' }).waitFor();
      if (width >= 1360)
        await page
          .getByRole('navigation', { name: 'Outline' })
          .getByRole('button', { name: 'Q1.1' })
          .click();
      else await page.getByLabel('Jump to').selectOption('item:Q1.1');
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `${dir}/workspace-${name}-${scheme}.png` });
    });
  }
}
