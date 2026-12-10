import { expect, goInApp, signInUi, test } from './fixtures';

/** L2 Console against the real API: what an administrator can do, and what everyone else is refused by the server. */
test.describe('Console for a platform administrator', () => {
  test('overview shows health, release status and recent events', async ({ page, staff }) => {
    await signInUi(page, await staff('platform_admin', { subjectId: '*' }));
    await goInApp(page, '/console');
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await expect(page.getByText('Reachable')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Release status' })).toBeVisible();
    await expect(page.getByText(/^Release #\d+/).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recent events' })).toBeVisible();
  });

  test('creates an account, assigns and revokes a role with reasons, and finds it all in the audit log', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('platform_admin', { subjectId: '*' }));
    await goInApp(page, '/console/staff');
    const email = `new-${Date.now()}@chordially.test`;

    await page.getByRole('button', { name: 'New staff account' }).click();
    let dialog = page.getByRole('dialog', { name: 'New staff account' });
    await dialog.getByLabel('Email').fill(email);
    await dialog.getByLabel('Temporary password').fill('a-long-password-1');
    await expect(dialog.getByRole('button', { name: 'Create account' })).toBeDisabled();
    await dialog.getByLabel('Reason').fill('joining the content team');
    await dialog.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText(`Created ${email}.`)).toBeVisible();

    await page.getByRole('button', { name: `Assign a role to ${email}` }).click();
    dialog = page.getByRole('dialog', { name: `Assign a role to ${email}` });
    await dialog.getByLabel('Role').selectOption('reviewer');
    await dialog.getByLabel('Reason').fill('second reviewer for maths');
    await dialog.getByRole('button', { name: 'Assign role' }).click();
    await expect(page.getByText(`Role assigned to ${email}.`)).toBeVisible();

    const revoke = page.getByRole('button', {
      name: `Revoke Reviewer · Mathematics from ${email}`,
    });
    await revoke.click();
    dialog = page.getByRole('dialog', { name: 'Revoke role' });
    await dialog.getByLabel('Reason').fill('reviewer no longer needed');
    await dialog.getByRole('button', { name: 'Revoke role' }).click();
    await expect(revoke).toHaveCount(0);

    await page
      .getByRole('navigation', { name: 'Console navigation' })
      .getByRole('link', { name: 'Audit log' })
      .click();
    await page.getByLabel('Action').fill('role.revoked');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(
      page.getByRole('cell', { name: 'reviewer no longer needed' }).first(),
    ).toBeVisible();
    // Personal data is masked in the log: the new account's email never appears in full.
    await page.getByLabel('Action').fill('staff.created');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(
      page.getByRole('cell', { name: 'joining the content team' }).first(),
    ).toBeVisible();
    await expect(page.getByText(email)).toHaveCount(0);
  });

  test('cannot change their own roles or disable themselves', async ({ page, staff }) => {
    const me = await staff('platform_admin', { subjectId: '*' });
    await signInUi(page, me);
    await goInApp(page, '/console/staff');
    const row = page.getByRole('row').filter({ hasText: me.email });
    await expect(row).toContainText('(you)');
    await expect(row.getByRole('button')).toHaveCount(0);
  });

  test('turns a feature flag on with a reason', async ({ page, staff }) => {
    await signInUi(page, await staff('platform_admin', { subjectId: '*' }));
    await goInApp(page, '/console/flags');
    const key = `e2e.flag-${Date.now()}`;
    await page.getByRole('button', { name: 'New flag' }).click();
    const dialog = page.getByRole('dialog', { name: 'New flag' });
    await dialog.getByLabel('Key').fill(key);
    await dialog.getByLabel('Reason').fill('try the e2e flag');
    await dialog.getByRole('button', { name: 'Create, turned on' }).click();
    await expect(page.getByRole('button', { name: `Turn off ${key}` })).toBeVisible();
  });

  test('sees content releases, including rollbacks and withdrawals, read-only', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('platform_admin', { subjectId: '*' }));
    await goInApp(page, '/console/content');
    await expect(page.getByRole('heading', { level: 1, name: 'Content releases' })).toBeVisible();
    await expect(page.getByText(/Live in production/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /promote|rollback|withdraw/i })).toHaveCount(0);
  });
});

test.describe('Console refusals', () => {
  test('a subject-scoped administrator gets no platform-wide controls, and the server refuses them', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('platform_admin', { subjectId: 'mathematics' }));
    await goInApp(page, '/console');
    await expect(page.getByRole('heading', { name: 'Release status' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Access and flags' })).toHaveCount(0);
    await goInApp(page, '/console/staff');
    await expect(page.getByRole('heading', { level: 1, name: 'Staff and roles' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New staff account' })).toHaveCount(0);
    await goInApp(page, '/console/flags');
    await expect(page.getByRole('heading', { name: 'Could not load flags' })).toBeVisible();
    await expect(page.getByText("You don't have permission to see this.")).toBeVisible();
    await goInApp(page, '/console/audit');
    await expect(page.getByLabel('Subject')).toHaveValue('mathematics');
    await page.getByLabel('Subject').fill('physics');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(
      page.getByText("You don't have permission to do this in that subject."),
    ).toBeVisible();
  });

  test('an editor cannot reach any Console page', async ({ page, staff }) => {
    await signInUi(page, await staff('editor'));
    for (const path of [
      '/console',
      '/console/staff',
      '/console/audit',
      '/console/flags',
      '/console/content',
    ]) {
      await goInApp(page, path);
      await expect(
        page.getByRole('heading', { name: "You don't have access to this area" }),
      ).toBeVisible();
    }
  });
});
