import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

const PASSWORD = 'a-long-enough-password';

async function answer(page: Page) {
  // A person takes more than a moment to read a question; the server ignores implausibly fast answers.
  await page.waitForTimeout(700);
  const scope = page.locator('main');
  const radio = scope.getByRole('radio').first();
  if (await radio.count()) await radio.check({ force: true });
  else await scope.locator('input[type="text"]').first().fill('3');
}

async function practise(page: Page, objective: string, questions: number) {
  await page.goto(`/app/#/practise/${objective}`);
  await page.getByRole('button', { name: 'Start session' }).click();
  for (let i = 0; i < questions; i += 1) {
    await answer(page);
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expect(page.getByRole('status').first()).toBeVisible();
    if (i < questions - 1) await page.getByRole('button', { name: 'Next question' }).click();
  }
}

async function verified(page: Page, objective: string, count: number) {
  await page.goto('/app/#/progress');
  await expect(page.locator('.tbl-row', { hasText: objective })).toContainText(
    `${count} verified`,
    {
      timeout: 30_000,
    },
  );
}

/** Progress the server derived, which another device's answers contribute to (this device holds none of them). */
async function counted(page: Page, objective: string, count: number) {
  await page.goto('/app/#/progress');
  await expect(page.locator('.tbl-row', { hasText: objective })).toContainText(
    new RegExp(`of your last ${count} counted answers`),
    { timeout: 30_000 },
  );
}

async function signIn(page: Page, email: string) {
  await page.goto('/app/#/account');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  // The heading appears as soon as the session starts; this note appears once the guest history is attached and the
  // device is registered, which is what later steps depend on.
  await expect(page.getByText(/now part of your account|You are signed in\./)).toBeVisible({
    timeout: 30_000,
  });
}

async function newDevice(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

test.describe('learner accounts on the real API', () => {
  test('a guest registers keeping every answer, stays signed in across a reload, and a second device sees the same progress', async ({
    page,
    browser,
  }) => {
    const email = `e2e-${Date.now()}-a@example.test`;
    await page.goto('/app/#/');
    await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await practise(page, 'QE2', 2);
    await verified(page, 'QE2', 2);

    // Registration is offered, never forced: this is the first time the learner is asked anything.
    await page.goto('/app/#/account');
    await expect(page.getByText(/using Chordially as a guest/i)).toBeVisible();
    await page.getByRole('button', { name: 'Create an account instead' }).click();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(email)).toBeVisible();
    await verified(page, 'QE2', 2);

    // Nothing secret is in browser storage, and the refresh cookie is not readable by the page.
    const stored = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open('chordially');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction('kv');
      const all = await new Promise<{ k: unknown; v: unknown }[]>((res) => {
        const out: { k: unknown; v: unknown }[] = [];
        tx.objectStore('kv').openCursor().onsuccess = (e) => {
          const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
          if (c) {
            out.push({ k: c.key, v: c.value });
            c.continue();
          } else res(out);
        };
      });
      return {
        kv: JSON.stringify(all),
        cookie: document.cookie,
        ls: JSON.stringify({ ...localStorage }),
      };
    });
    expect(stored.cookie).not.toContain('chordially_rt');
    expect(stored.ls).not.toMatch(/token|secret|password/i);
    expect(stored.kv).not.toMatch(/"token"|deviceSecret|password/);
    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === 'chordially_rt')).toMatchObject({
      httpOnly: true,
      sameSite: 'Lax',
    });

    await page.goto('/app/#/account');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await verified(page, 'QE2', 2);

    // Another device: sign in and the account's progress is there, held by the server.
    const other = await newDevice(browser);
    await other.page.goto('/app/#/');
    await expect(other.page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await signIn(other.page, email);
    await counted(other.page, 'QE2', 2);
    await expect(other.page.getByText(/Sign out this session/)).toHaveCount(0);

    // Signing out on the second device does not sign out the first, and leaves that device as a fresh guest.
    await other.page.goto('/app/#/account');
    await other.page.getByRole('button', { name: 'Sign out' }).first().click();
    await other.page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
    await expect(other.page.getByText(/using Chordially as a guest/i)).toBeVisible({
      timeout: 30_000,
    });
    await verified(other.page, 'QE2', 0);
    await page.goto('/app/#/account');
    await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible();
    await other.context.close();
  });

  test('a guest on a second device merges into an existing account: both devices’ answers are kept, once', async ({
    page,
    browser,
  }) => {
    const email = `e2e-${Date.now()}-b@example.test`;
    await page.goto('/app/#/');
    await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await practise(page, 'QE2', 2);
    await verified(page, 'QE2', 2);
    await page.goto('/app/#/account');
    await page.getByRole('button', { name: 'Create an account instead' }).click();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
      timeout: 30_000,
    });

    const guest = await newDevice(browser);
    await guest.page.goto('/app/#/');
    await expect(guest.page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await practise(guest.page, 'QE3', 2);
    await verified(guest.page, 'QE3', 2);
    await signIn(guest.page, email);
    await expect(guest.page.getByText(/now part of your account/i)).toBeVisible();
    await verified(guest.page, 'QE3', 2);
    await counted(guest.page, 'QE2', 2);

    // The first device picks up what the second one did, and nothing is counted twice.
    await page.goto('/app/#/progress');
    await page.reload();
    await counted(page, 'QE3', 2);
    await expect(page.locator('.tbl-row', { hasText: 'QE2' })).toContainText('2 verified');
    await guest.context.close();
  });

  test('a wrong password is refused plainly, and a session ended elsewhere is noticed', async ({
    page,
    browser,
  }) => {
    const email = `e2e-${Date.now()}-c@example.test`;
    await page.goto('/app/#/account');
    await page.getByRole('button', { name: 'Create an account instead' }).click();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
      timeout: 30_000,
    });

    const other = await newDevice(browser);
    await other.page.goto('/app/#/account');
    await other.page.getByLabel('Email').fill(email);
    await other.page.getByLabel('Password').fill('not-the-right-password');
    await other.page.getByRole('button', { name: 'Sign in' }).click();
    await expect(other.page.getByRole('alert')).toContainText(
      'The email or password is not right.',
    );
    await signIn(other.page, email);

    // From the first device, sign the other one out. Its next sync finds the session over.
    await page.goto('/app/#/account');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign out this session' })).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Sign out this session' }).click();
    await expect(page.getByRole('button', { name: 'Sign out this session' })).toHaveCount(0);
    await other.page.reload();
    await expect(other.page.getByText(/Your session ended, so nothing is syncing/)).toBeVisible({
      timeout: 30_000,
    });
    await other.context.close();
  });

  test('a device unlinked while it held unsent answers keeps them, says so, and sends them after the learner links it again', async ({
    page,
    browser,
  }) => {
    const email = `e2e-${Date.now()}-d@example.test`;
    await page.goto('/app/#/account');
    await page.getByRole('button', { name: 'Create an account instead' }).click();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
      timeout: 30_000,
    });

    const other = await newDevice(browser);
    await other.page.goto('/app/#/');
    await expect(other.page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await signIn(other.page, email);
    const deviceId = await other.page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const open = indexedDB.open('chordially');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const get = open.result.transaction('kv').objectStore('kv').get('deviceId');
            get.onsuccess = () => resolve(get.result as string);
          };
        }),
    );

    // The second device answers with no connection, so the answer is only on that device.
    await other.context.setOffline(true);
    await practise(other.page, 'QE3', 1);

    // Meanwhile the learner unlinks it from their first device.
    await page.goto('/app/#/account');
    await page.reload();
    const row = page.locator('li', { hasText: `Device ${deviceId.slice(0, 8)}` });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByRole('button', { name: 'Unlink' }).click();
    await expect(row).toContainText('unlinked');

    // Back online, the second device is refused. Its answer is kept and is not shown as synced.
    await other.context.setOffline(false);
    await other.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await other.page.goto('/app/#/progress');
    await expect(other.page.getByText(/This device was unlinked from your account/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      other.page.getByText(/1 answer is saved here and is not in your account yet/),
    ).toBeVisible();
    await verified(other.page, 'QE3', 0);
    await expect(other.page.locator('.tbl-row', { hasText: 'QE3' })).toContainText(
      '1 waiting to sync',
    );

    // Linking it again is the learner's choice. The device gets a new identity, and the answer goes up under it.
    await other.page.getByRole('button', { name: 'Link this device again' }).click();
    await expect(other.page.getByText(/This device was unlinked from your account/)).toHaveCount(
      0,
      {
        timeout: 30_000,
      },
    );
    await expect(other.page.locator('.tbl-row', { hasText: 'QE3' })).toContainText(
      '0 waiting to sync',
      {
        timeout: 30_000,
      },
    );
    const fresh = await other.page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const open = indexedDB.open('chordially');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const get = open.result.transaction('kv').objectStore('kv').get('deviceId');
            get.onsuccess = () => resolve(get.result as string);
          };
        }),
    );
    expect(fresh).not.toBe(deviceId);
    await other.context.close();
  });

  test('an answer the server stored but whose reply was lost settles from the server’s verdict after the device is unlinked', async ({
    page,
    browser,
  }) => {
    const email = `e2e-${Date.now()}-e@example.test`;
    await page.goto('/app/#/account');
    await page.getByRole('button', { name: 'Create an account instead' }).click();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
      timeout: 30_000,
    });

    const other = await newDevice(browser);
    await other.page.goto('/app/#/');
    await expect(other.page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await signIn(other.page, email);
    const kv = (key: string) =>
      other.page.evaluate(
        (k) =>
          new Promise<string>((resolve, reject) => {
            const open = indexedDB.open('chordially');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const get = open.result.transaction('kv').objectStore('kv').get(k);
              get.onsuccess = () => resolve(get.result as string);
            };
          }),
        key,
      );
    const deviceId = await kv('deviceId');

    // The server stores and verifies the answer, but the browser never receives the reply.
    let loseReplies = true;
    await other.page.route('**/v1/evidence', async (route) => {
      if (!loseReplies) return route.continue();
      await route.fetch().catch(() => undefined);
      await route.abort().catch(() => undefined);
    });
    await practise(other.page, 'QE3', 1);
    await expect(async () => {
      const rows = await other.page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open('chordially');
            open.onsuccess = () => {
              const all = open.result.transaction('evidence').objectStore('evidence').getAll();
              all.onsuccess = () =>
                resolve((all.result as { synced: number }[]).filter((r) => r.synced === 0).length);
            };
          }),
      );
      expect(rows).toBe(1);
    }).toPass({ timeout: 15_000 });

    await page.goto('/app/#/account');
    await page.reload();
    const row = page.locator('li', { hasText: `Device ${deviceId.slice(0, 8)}` });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByRole('button', { name: 'Unlink' }).click();
    await expect(row).toContainText('unlinked');

    // The retry names a device that is now unlinked, yet the server already holds the answer: it settles, and nothing
    // is refused, parked as rejected or asked of the learner.
    loseReplies = false;
    await other.page.goto('/app/#/progress');
    await other.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(other.page.locator('.tbl-row', { hasText: 'QE3' })).toContainText(
      '0 waiting to sync',
      {
        timeout: 30_000,
      },
    );
    await expect(other.page.locator('.tbl-row', { hasText: 'QE3' })).not.toContainText(
      'not accepted',
    );
    await expect(other.page.getByText(/This device was unlinked from your account/)).toHaveCount(0);
    expect(await kv('deviceId')).toBe(deviceId);
    await other.context.close();
  });
});
