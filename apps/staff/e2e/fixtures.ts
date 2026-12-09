import { readFileSync } from 'node:fs';
import { expect, test as base } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createStaff, totp } from './api';
import type { TestStaff } from './api';

const adminToken = () =>
  (JSON.parse(readFileSync('e2e/.state/admin.json', 'utf8')) as { token: string }).token;

export const test = base.extend<{
  staff: (role: string, opts?: { enrolled?: boolean; subjectId?: string }) => Promise<TestStaff>;
}>({
  // eslint-disable-next-line no-empty-pattern
  staff: async ({}, use) => {
    await use((role, opts) => createStaff(adminToken(), role, opts));
  },
});
export { expect };

export async function fillCode(page: Page, code: string) {
  await page.getByRole('group', { name: 'Verification code' }).locator('input').first().click();
  await page.keyboard.type(code);
}

/** Full UI sign-in for a staff user created by the fixture: password, then enrol or verify. Returns after the shell loads. */
export async function signInUi(page: Page, user: TestStaff) {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/mfa$/);
  if (user.secret) {
    await fillCode(page, totp(user.secret, Date.now(), 1));
    await page.getByRole('button', { name: 'Verify' }).click();
  } else {
    const key = (await page.getByLabel('Setup key').textContent()) as string;
    await fillCode(page, totp(key.replace(/\s/g, '')));
    await page.getByRole('button', { name: 'Turn on verification' }).click();
  }
  await expect(page.locator('#sidebar')).toBeAttached();
  await expect(page.locator('main#main')).toBeVisible();
}

/** Client-side navigation, as typing a link would do. A full page load would drop the memory-only session. */
export async function goInApp(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}
