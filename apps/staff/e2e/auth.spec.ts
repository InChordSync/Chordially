import { expect, fillCode, goInApp, signInUi, test } from './fixtures';
import { totp } from './api';

test.describe('sign-in and MFA', () => {
  test('anonymous visitors are sent to sign-in and cannot see protected screens', async ({
    page,
  }) => {
    for (const path of ['/studio', '/console', '/studio/releases']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/sign-in$/);
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    }
  });

  test('a wrong password is refused with one neutral message', async ({ page, staff }) => {
    const u = await staff('author');
    await page.goto('/sign-in');
    await page.getByLabel('Email').fill(u.email);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('alert')).toHaveText(/email or password is incorrect/i);
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test('first sign-in enrols MFA, lands in Studio, and sign out ends the session', async ({
    page,
    staff,
  }) => {
    const u = await staff('editor');
    await signInUi(page, u);
    await expect(page).toHaveURL(/\/studio$/);
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await page.getByRole('button', { name: /^Account:/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto('/studio');
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test('an enrolled user must pass the code step; a wrong code is refused', async ({
    page,
    staff,
  }) => {
    const u = await staff('author', { enrolled: true });
    await page.goto('/sign-in');
    await page.getByLabel('Email').fill(u.email);
    await page.getByLabel('Password').fill(u.password);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/mfa$/);
    await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible();
    await fillCode(page, '000000');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('alert')).toContainText("didn't work");
    // Until MFA passes, protected screens stay out of reach.
    await goInApp(page, '/studio');
    await expect(page).toHaveURL(/\/mfa$/);
    await fillCode(page, totp(u.secret as string, Date.now(), 1));
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page).toHaveURL(/\/studio$/);
  });

  test('the token is never written to web storage or a readable cookie, yet a reload resumes the session', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('editor'));
    expect(
      await page.evaluate(() => window.sessionStorage.length + window.localStorage.length),
    ).toBe(0);
    expect(await page.evaluate(() => document.cookie)).toBe('');
    await page.reload();
    await expect(page).toHaveURL(/\/studio$/);
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  });

  test('signing out ends the resume, so the next reload asks for a sign-in', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('editor'));
    await page.getByRole('button', { name: /^Account:/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.reload();
    await expect(page).toHaveURL(/\/sign-in$/);
  });
});
