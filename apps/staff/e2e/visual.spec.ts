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
      await goInApp(page, '/studio/authoring');
      await page.screenshot({ path: `${dir}/stub-${name}-${scheme}.png`, fullPage: true });
    });
  }
}
