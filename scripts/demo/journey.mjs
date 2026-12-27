// pnpm demo:test — drives the running demo's learner app in Chrome: sign-in, prices, paywalls, a free lesson and
// practice, offline across a browser restart, sync, and a second learner. It buys nothing: a purchase needs a real
// wallet signature and a real Testnet payment, which only a person can give (docs/stellar-testnet-demo.md).
// For a fresh demo: once a learner has bought a subject, the "locked" checks for that learner no longer apply.
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ACCOUNTS, ROOT, STATE, loadSecrets, readConfig, totpCode } from './lib.mjs';

const { chromium } = createRequire(join(ROOT, 'apps', 'web', 'package.json'))('@playwright/test');
const config = readConfig();
const APP = `http://localhost:${config.DEMO_WEB_PORT}/app/`;
const { passwords } = loadSecrets();
const out = join(STATE, 'journey');
const profile = join(out, 'profile');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(`PASS  ${name}`);
  } catch (e) {
    results.push(`FAIL  ${name}: ${e.message.split('\n')[0]}`);
  }
}
let context;
let page;
async function open() {
  // The installed Chrome by default; set PW_CHANNEL= (empty) to use Playwright's Chromium.
  const channel = process.env.PW_CHANNEL ?? 'chrome';
  context = await chromium.launchPersistentContext(profile, {
    ...(channel ? { channel } : {}),
    viewport: { width: 1100, height: 900 },
  });
  page = context.pages()[0] ?? (await context.newPage());
}
const go = async (hash) => {
  await page.goto(`${APP}${hash}`);
  await page.waitForTimeout(600);
};
const seen = (text) => page.getByText(text).first().waitFor({ timeout: 15_000 });
// Closing a context lifts Playwright's offline emulation while the page is still running: a session refresh could
// then reach the server and lose its reply, which signs the learner out. Leave the app before closing.
const close = async () => {
  await page.goto('about:blank');
  await context.close();
};
const shot = (name) => page.screenshot({ path: join(out, `${name}.png`), fullPage: true });

async function signIn(who) {
  await go('#/account');
  await page.getByLabel('Email').fill(ACCOUNTS[who]);
  await page.getByLabel('Password').fill(passwords[who]);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Signed in', exact: true }).waitFor({ timeout: 30_000 });
  await seen(/now part of your account|You are signed in\./);
}

const PAYWALL = { mathematics: /Mathematics costs 2\.5 USDC/, chemistry: /Chemistry costs 3 USDC/ };
const evidence = () =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('chordially');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('evidence').objectStore('evidence').getAll();
          req.onsuccess = () => (resolve(req.result), open.result.close());
          req.onerror = () => reject(req.error);
        };
      }),
  );

async function answerOne() {
  await page.waitForTimeout(800);
  const radio = page.locator('main').getByRole('radio').first();
  if (await radio.count()) await radio.check({ force: true });
  else await page.locator('main input[type="text"]').first().fill('3');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await page.getByRole('status').first().waitFor();
}

await open();
await check('learner 1 signs in through the normal form', () => signIn('learner1'));
await check('subjects show their prices', async () => {
  await go('#/subjects');
  await seen('2.5 USDC');
  await seen('3 USDC');
  await shot('1-subjects');
});
for (const [id, paywall] of Object.entries(PAYWALL))
  await check(`${id}: units listed and locked`, async () => {
    await go(`#/subjects/${id}`);
    await seen(paywall);
    const crumb = await page.getByRole('navigation', { name: 'Breadcrumb' }).innerText();
    if (!crumb.toLowerCase().includes(id))
      throw new Error(`breadcrumb names another subject: ${crumb}`);
    await seen(id === 'mathematics' ? /Algebra Basics/ : /Atomic Structure/);
    await shot(`2-${id}`);
  });

const FREE = 'english.comprehension';
const objective = JSON.parse(readFileSync(join(STATE, 'content', FREE, 'unit.json'), 'utf8'))
  .objectives[0].id;
await check('free subject: a unit opens', async () => {
  await go(`#/learn/u/${FREE}`);
  await seen(/Reading comprehension/);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForTimeout(3000);
  await shot('3-unit');
});
await check('a lesson opens and a practice answer is checked', async () => {
  await go(`#/learn/${objective}`);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await shot('3b-lesson');
  await go(`#/practise/${objective}`);
  await page.getByRole('button', { name: 'Start session' }).click();
  await answerOne();
  await shot('4-practise');
});

await page.waitForTimeout(3000);
await close();
await open();
await context.setOffline(true);
await check('offline after a browser restart: lesson and practice still work', async () => {
  await go(`#/learn/u/${FREE}`);
  await go(`#/practise/${objective}`);
  const start = page.getByRole('button', { name: 'Start session' });
  const next = page.getByRole('button', { name: 'Next question' });
  await start
    .or(next)
    .or(page.getByRole('button', { name: 'Check answer' }))
    .first()
    .waitFor();
  if (await start.count()) await start.click();
  else if (await next.count()) await next.click();
  await answerOne();
  if (!(await evidence()).some((e) => !e.synced)) throw new Error('no unsynced answer was saved');
  await shot('5-offline');
});
await check('offline: paid subjects stay locked', async () => {
  await go('#/subjects/chemistry');
  await seen(PAYWALL.chemistry);
});
await close();
await open();
await check('offline after a second restart: the answer is still there', async () => {
  await context.setOffline(true);
  await go('#/');
  if (!(await evidence()).some((e) => !e.synced)) throw new Error('the unsynced answer was lost');
});
await check('reconnected: every answer synchronises', async () => {
  await context.setOffline(false);
  await go('#/account');
  await page.reload();
  for (let i = 0; i < 30; i += 1) {
    const all = await evidence();
    if (all.length && all.every((e) => e.synced && !e.rejectedReason)) return;
    await page.waitForTimeout(1000);
  }
  throw new Error('answers were still unsynced or refused after 30s');
});

await check('learner 2 on the same device sees both paid subjects locked', async () => {
  await go('#/account');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Email').waitFor();
  await signIn('learner2');
  for (const [id, paywall] of Object.entries(PAYWALL)) {
    await go(`#/subjects/${id}`);
    await seen(paywall);
  }
});
await context.close();

const STUDIO = `http://localhost:${config.DEMO_STUDIO_PORT}`;
await open();
for (const who of ['editor', 'finance'])
  await check(
    `Studio: ${who} signs in with password and one-time code and sees the subjects`,
    async () => {
      await context.clearCookies();
      await page.goto(`${STUDIO}/sign-in`);
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await page.locator('#email').fill(ACCOUNTS[who]);
      await page.locator('#password').fill(passwords[who]);
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByRole('heading', { name: 'Two-step verification' }).waitFor();
      // A code is accepted once: wait for a fresh one in case this account's was just used.
      await page.waitForTimeout(30_500 - (Date.now() % 30_000));
      await page.getByRole('textbox').first().click();
      await page.keyboard.type(totpCode(loadSecrets().totp[who]));
      await page
        .getByRole('button', { name: /Verify|Continue|Confirm/ })
        .click()
        .catch(() => {});
      await page
        .getByRole('heading', { name: 'Two-step verification' })
        .waitFor({ state: 'hidden' });
      if (who === 'finance') {
        await page.goto(`${STUDIO}/studio/pricing`);
        await page.getByRole('heading', { name: 'Subject access & pricing' }).waitFor();
        await seen(/Mathematics/);
        await seen(/Chemistry/);
        await page.waitForTimeout(1000);
        await shot(`6-studio-${who}`);
      } else
        for (const subject of ['mathematics', 'chemistry']) {
          await page.goto(`${STUDIO}/studio/releases?subject=${subject}`);
          await page.getByRole('heading', { name: 'Releases', exact: true }).waitFor();
          await seen(/1\.0\.0|Published|Production/);
          await page.waitForTimeout(1500);
          await shot(`6-studio-${who}-${subject}`);
        }
    },
  );
await context.close();

console.log(results.join('\n'));
console.log(`Screenshots: ${out}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
