import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { readEvidence } from './helpers';

const PASSWORD = 'a-long-enough-password';

async function fill(page: Page, email: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
}
const signedIn = (page: Page) =>
  expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
    timeout: 30_000,
  });
async function register(page: Page, email: string) {
  await page.getByRole('button', { name: 'Create an account instead' }).click();
  await fill(page, email);
  await page.getByRole('button', { name: 'Create account' }).click();
  await signedIn(page);
}
async function signIn(page: Page, email: string) {
  await fill(page, email);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
}
async function practiseOffline(page: Page, context: BrowserContext) {
  await page.goto('/app/#/practise/QE1');
  await page.getByRole('button', { name: 'Start session' }).click();
  await context.setOffline(true);
  await page.waitForTimeout(700);
  await page.locator('main').getByRole('radio').first().check({ force: true });
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.getByRole('status').first()).toBeVisible();
  expect((await readEvidence(page)).filter((e) => !e.synced)).toHaveLength(1);
  await context.setOffline(false);
  await expect
    .poll(async () => (await readEvidence(page)).filter((e) => !e.synced).length, {
      timeout: 30_000,
    })
    .toBe(0);
  await page.getByRole('button', { name: 'End session' }).click();
}
/** What the server holds for a learner, asked for outside the browser. */
async function serverAnswers(email: string): Promise<string[]> {
  // Through the app server's own proxy, so this follows whichever ports the run uses.
  const api = new URL(test.info().project.use.baseURL as string).origin;
  const json = { 'content-type': 'application/json' };
  const login = await fetch(`${api}/v1/auth/login`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const { token } = (await login.json()) as { token: string };
  const res = await fetch(`${api}/v1/me/export`, {
    method: 'POST',
    headers: { ...json, authorization: `Bearer ${token}` },
    body: JSON.stringify({ password: PASSWORD }),
  });
  return ((await res.json()) as { evidence: { evidenceId: string }[] }).evidence.map(
    (e) => e.evidenceId,
  );
}

test.describe('the next learner on a device, on the real API', () => {
  test.skip(
    ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
    'holds replies back with desktop Chromium routing',
  );

  for (const reply of ['is slow', 'is lost'] as const) {
    test(`owns it and syncs once when the new guest's reply ${reply}`, async ({
      page,
      context,
    }) => {
      const stamp = `${Date.now()}-${reply.slice(3)}`;
      const [a, b] = [`claim-a-${stamp}@example.test`, `claim-b-${stamp}@example.test`];
      await page.goto('/app/#/account');
      await register(page, b);
      await signOut(page);
      await page.waitForTimeout(2000);
      await register(page, a);

      // The server creates the next guest at once; the device hears of it late, or never.
      let created = 0;
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      await context.route('**/v1/profiles', async (route) => {
        const response = await route.fetch();
        created += 1;
        if (created > 1) return route.fulfill({ response });
        await held;
        return reply === 'is slow' ? route.fulfill({ response }) : route.abort('connectionreset');
      });
      await signOut(page);
      await expect.poll(() => created).toBe(1);
      await signIn(page, b);
      await page.waitForTimeout(1500);
      // Nobody is signed in over an identity that is still on its way.
      await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toHaveCount(0);
      release();
      if (reply === 'is lost') {
        await page.waitForTimeout(1500);
        const submit = page.getByRole('button', { name: 'Sign in', exact: true });
        if (await submit.isVisible()) await signIn(page, b);
      }
      await signedIn(page);

      await practiseOffline(page, context);
      await expect(page.getByText(/device was unlinked/)).toHaveCount(0);
      const mine = await serverAnswers(b);
      expect(mine).toHaveLength(1);
      expect(await serverAnswers(a)).toHaveLength(0);
    });
  }

  test('keeps the device for the learner who signed in first when a second tab tries another', async ({
    page,
    context,
  }) => {
    const stamp = Date.now();
    const [a, b] = [`tab-a-${stamp}@example.test`, `tab-b-${stamp}@example.test`];
    await page.goto('/app/#/account');
    await register(page, b);
    await signOut(page);
    await register(page, a);
    await signOut(page);
    const other = await context.newPage();
    await other.goto('/app/#/account');
    await expect(other.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await page.waitForTimeout(1500);

    await fill(page, a);
    await fill(other, b);
    await Promise.all([
      page.getByRole('button', { name: 'Sign in', exact: true }).click(),
      other.getByRole('button', { name: 'Sign in', exact: true }).click(),
    ]);
    const refused = /Another account was signed in/;
    const won = async (p: Page) =>
      (await p.getByRole('heading', { name: 'Signed in', exact: true }).count()) > 0;
    await expect
      .poll(
        async () =>
          (await page.getByText(refused).count()) + (await other.getByText(refused).count()),
        {
          timeout: 30_000,
        },
      )
      .toBe(1);
    const winner = (await won(page)) ? page : other;
    const [email, loser] = winner === page ? [a, b] : [b, a];
    await signedIn(winner);
    await practiseOffline(winner, context);
    expect(await serverAnswers(email)).toHaveLength(1);
    expect(await serverAnswers(loser)).toHaveLength(0);
  });
});
