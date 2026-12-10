import { expect, goInApp, signInUi, test } from './fixtures';
import { API } from './api';

test.describe('permission-aware navigation and routes', () => {
  test('an author sees authoring but neither Review nor Console, and is refused by URL', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('author'));
    const nav = page.getByRole('navigation', { name: 'Studio navigation' });
    await expect(nav.getByRole('link', { name: 'Authoring' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Review' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Console' })).toHaveCount(0);
    await goInApp(page, '/studio/review');
    await expect(
      page.getByRole('heading', { name: "You don't have access to this area" }),
    ).toBeVisible();
    await goInApp(page, '/console');
    await expect(
      page.getByRole('heading', { name: "You don't have access to this area" }),
    ).toBeVisible();
  });

  test('a reviewer sees Review but not Authoring', async ({ page, staff }) => {
    await signInUi(page, await staff('reviewer'));
    const nav = page.getByRole('navigation', { name: 'Studio navigation' });
    await expect(nav.getByRole('link', { name: 'Review' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Authoring' })).toHaveCount(0);
    await goInApp(page, '/studio/authoring');
    await expect(
      page.getByRole('heading', { name: "You don't have access to this area" }),
    ).toBeVisible();
  });

  test('an administrator reaches Console, and Studio and Console navigation both work', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('platform_admin', { subjectId: '*' }));
    await expect(page).toHaveURL(/\/studio$/);
    await page.getByRole('link', { name: 'Console' }).click();
    await expect(page).toHaveURL(/\/console$/);
    await expect(
      page
        .getByRole('navigation', { name: 'Console navigation' })
        .getByRole('link', { name: 'Audit log' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Audit log' }).first().click();
    await expect(page).toHaveURL(/\/console\/audit$/);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Audit log');
    await page.getByRole('link', { name: 'Studio' }).first().click();
    await expect(page).toHaveURL(/\/studio$/);
  });

  test('a support user with no Studio or Console permission sees the no-access state', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('support'));
    await expect(page.getByRole('heading', { name: 'No staff roles yet' })).toBeVisible();
  });
});

test.describe('Studio dashboard', () => {
  test('shows the seeded unit through the live API', async ({ page, staff, request }) => {
    // Other specs publish, promote and roll back, so the live release is read from the API rather than assumed.
    const manifest = await request.get(
      `${API}/v1/content/mathematics/mathematics.quadratic-equations/manifest`,
    );
    expect(manifest.status()).toBe(200);
    const live = ((await manifest.json()) as { release: { sequence: number } }).release.sequence;
    await signInUi(page, await staff('editor'));
    await expect(page.getByLabel('Versions by state')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What is live' })).toBeVisible();
    await expect(page.getByText(new RegExp(`Release #${live}\\b`)).first()).toBeVisible();
  });
});
