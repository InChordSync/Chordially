import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { readEvidence } from './helpers';

/**
 * A learner practises offline, restarts the browser and reconnects, while another Chordially on the same machine is
 * still running. Cookies are kept per host name, not per port, so both apps read and write one refresh cookie: that is
 * how a learner lost a session that the server had never revoked. Two real APIs and two built apps run here. "Server
 * stopped" stops the app's own server, which is all the browser can reach; the API keeps its in-memory sessions.
 */
const web = fileURLToPath(new URL('..', import.meta.url));
const api = join(web, '..', 'api');
const content = join(web, '../../content/mathematics/quadratic-equations');
const vite = join(
  dirname(createRequire(import.meta.url).resolve('vite/package.json')),
  'bin/vite.js',
);
const PASSWORD = 'a-long-enough-password';
const APP = { api: 3121, web: 4181 };
const OTHER = { api: 3122, web: 4182 };
const url = (port: number) => `http://localhost:${port}/app/`;

const children: ChildProcess[] = [];
async function start(args: string[], cwd: string, env: Record<string, string>, ready: string) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'ignore',
  });
  children.push(child);
  await expect
    .poll(
      () =>
        fetch(ready).then(
          (r) => r.ok,
          () => false,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  return child;
}
const startApi = (ports: typeof APP) =>
  start(
    ['dist/main.js'],
    api,
    {
      NODE_ENV: 'development',
      STORE: 'memory',
      PORT: String(ports.api),
      TOKEN_SECRET: 'e2e-token-secret-at-least-32-characters-long',
      PROFILE_RATE_LIMIT_PER_MINUTE: '1000',
      RATE_LIMIT_PER_MINUTE: '5000',
      CORS_ORIGINS: `http://localhost:${ports.web}`,
      CONTENT_SEED_DIR: content,
    },
    `http://localhost:${ports.api}/v1/health`,
  );
/** The build the Playwright configuration made for the offline tests. */
const startWeb = (ports: typeof APP) =>
  start(
    [vite, 'preview', '--outDir', 'dist/e2e', '--port', String(ports.web), '--strictPort'],
    web,
    { WEB_API_URL: `http://localhost:${ports.api}` },
    url(ports.web),
  );
const stop = (child: ChildProcess) =>
  new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });

async function signedIn(page: Page) {
  await expect(page.getByRole('heading', { name: 'Signed in', exact: true })).toBeVisible({
    timeout: 30_000,
  });
}
async function account(page: Page, base: string, email: string, create: boolean) {
  await page.goto(`${base}#/account`);
  if (create) await page.getByRole('button', { name: 'Create an account instead' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: create ? 'Create account' : 'Sign in' }).click();
  await signedIn(page);
  await expect(page.getByText(/now part of your account|You are signed in\./)).toBeVisible({
    timeout: 30_000,
  });
}
/** Answers `questions` more, starting a session or carrying on with the one a restart left open. */
async function practise(page: Page, questions: number) {
  await page.goto(`${url(APP.web)}#/practise/QE1`);
  const startSession = page.getByRole('button', { name: 'Start session' });
  const next = page.getByRole('button', { name: 'Next question' });
  const check = page.getByRole('button', { name: 'Check answer' });
  await expect(startSession.or(next).or(check).first()).toBeVisible({ timeout: 30_000 });
  if (await startSession.count()) await startSession.click();
  for (let i = 0; i < questions; i += 1) {
    await expect(next.or(check).first()).toBeVisible();
    if (await next.count()) await next.click();
    await page.waitForTimeout(700);
    const radio = page.locator('main').getByRole('radio').first();
    if (await radio.count()) await radio.check({ force: true });
    else await page.locator('main input[type="text"]').first().fill('3');
    await check.click();
    await expect(page.getByRole('status').first()).toBeVisible();
  }
}
const unsynced = async (page: Page) => (await readEvidence(page)).filter((e) => !e.synced).length;
/** What the server holds for this account, asked for outside the browser. */
async function serverAnswers(email: string): Promise<string[]> {
  const base = `http://localhost:${APP.api}`;
  const json = { 'content-type': 'application/json' };
  const login = await fetch(`${base}/v1/auth/login`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const { token } = (await login.json()) as { token: string };
  const res = await fetch(`${base}/v1/me/export`, {
    method: 'POST',
    headers: { ...json, authorization: `Bearer ${token}` },
    body: JSON.stringify({ password: PASSWORD }),
  });
  return ((await res.json()) as { evidence: { evidenceId: string }[] }).evidence.map(
    (e) => e.evidenceId,
  );
}

test.describe('session recovery after an offline browser restart', () => {
  test.skip(
    ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
    'restarts desktop Chromium',
  );
  test.afterAll(() => children.forEach((c) => c.kill('SIGTERM')));

  test('recovers and synchronises by itself; a revoked session asks to sign in and keeps the answers', async ({
    channel,
  }, info) => {
    test.setTimeout(180_000);
    const profile = info.outputPath('profile');
    let context!: BrowserContext;
    let page!: Page;
    const open = async (offline: boolean) => {
      context = await chromium.launchPersistentContext(profile, channel ? { channel } : {});
      page = context.pages()[0] ?? (await context.newPage());
      await context.setOffline(offline);
    };
    const restart = async (offline: boolean) => {
      await context.close();
      await open(offline);
    };

    await startApi(APP);
    await startApi(OTHER);
    let server = await startWeb(APP);
    await startWeb(OTHER);
    const email = `recovery-${Date.now()}@example.test`;
    await open(false);

    // The other app was used first and is still signed in; this one is signed in after it.
    await account(page, url(OTHER.web), `other-${email}`, true);
    await account(page, url(APP.web), email, true);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await signedIn(page);
    await practise(page, 2);
    await expect.poll(() => unsynced(page), { timeout: 30_000 }).toBe(0);

    // Server stopped, network off, browser restarted: the learner keeps practising.
    await stop(server);
    await restart(true);
    await practise(page, 3);
    expect(await unsynced(page)).toBe(3);

    // The network returns and the other app's tab is restored before this app's server is back.
    await context.setOffline(false);
    await page.goto(`${url(OTHER.web)}#/account`);
    await page.waitForTimeout(2000);
    server = await startWeb(APP);
    await restart(false);
    await page.goto(`${url(APP.web)}#/account`);
    await signedIn(page);
    await expect.poll(() => unsynced(page), { timeout: 30_000 }).toBe(0);
    await expect(page.getByText(/Your session ended/)).toHaveCount(0);
    const first = await serverAnswers(email);
    expect(first).toHaveLength(5);
    expect(new Set(first).size).toBe(5);

    // Another account on this device inherits nothing.
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
    await account(page, url(APP.web), `second-${email}`, true);
    expect(await readEvidence(page)).toHaveLength(0);
    expect(await serverAnswers(`second-${email}`)).toHaveLength(0);
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();

    // A session revoked while the learner was away must still ask for the password, and lose nothing.
    await account(page, url(APP.web), email, false);
    await stop(server);
    await restart(true);
    await practise(page, 2);
    const elsewhere = `http://localhost:${APP.api}`;
    const login = await fetch(`${elsewhere}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    const { token } = (await login.json()) as { token: string };
    await fetch(`${elsewhere}/v1/me/sessions`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}` },
    });
    server = await startWeb(APP);
    await restart(false);
    await page.goto(`${url(APP.web)}#/account`);
    await expect(page.getByText(/Your session ended/).first()).toBeVisible({ timeout: 30_000 });
    expect(await unsynced(page)).toBe(2);
    expect((await context.cookies()).find((c) => c.name === 'chordially_rt')).toBeUndefined();

    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await signedIn(page);
    await expect.poll(() => unsynced(page), { timeout: 30_000 }).toBe(0);
    const all = await serverAnswers(email);
    expect(all).toHaveLength(7);
    expect(new Set(all).size).toBe(7);
    await context.close();
  });
});
