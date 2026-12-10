import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { API } from './api';
import { expect, goInApp, signInUi, test } from './fixtures';

const UNIT = 'mathematics.quadratic-equations';
const unitDir = join(process.cwd(), '../../content/mathematics/quadratic-equations');
const items = JSON.parse(readFileSync(join(unitDir, 'items.json'), 'utf8')) as {
  id: string;
  bank: string;
  responseType: string;
  choices?: { id: string; correct: boolean }[];
  accepted?: { value: number }[];
}[];
const main = items.filter((i) => i.bank === 'main');
const adminToken = () =>
  (JSON.parse(readFileSync('e2e/.state/admin.json', 'utf8')) as { token: string }).token;

/** What a learner of this deployment receives: the learner app's own manifest request, against the real API. */
async function served(request: APIRequestContext) {
  const res = await request.get(`${API}/v1/content/mathematics/${UNIT}/manifest`);
  expect(res.status()).toBe(200);
  return (await res.json()) as { release: { id: string; sequence: number; environment: string } };
}

async function answerAll(page: Page) {
  for (const item of main) {
    const card = page
      .getByTestId('blind-item')
      .filter({ hasText: `Question ${item.id}` })
      .first();
    if (item.responseType === 'multiple_choice') {
      const key = (item.choices ?? []).find((c) => c.correct)!.id.toUpperCase();
      await card.getByRole('radio', { name: new RegExp(`^${key}`) }).click();
    } else {
      await card.getByLabel(`Your answer for ${item.id}`).fill(String(item.accepted![0]!.value));
    }
  }
}

async function submit(page: Page) {
  await page.getByRole('button', { name: 'Submit for review' }).first().click();
  await page.getByLabel('Note for the reviewer').fill('ready for review');
  await page.getByRole('dialog').getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText(/is in review and cannot be changed/)).toBeVisible();
  return new URL(page.url()).pathname.split('/').pop() as string;
}

/** Blind solve, then either a blocking finding (returned) or a clean review. */
async function review(rp: Page, versionId: string, blocking: string | null) {
  await goInApp(rp, `/studio/review/mathematics/${versionId}`);
  await rp.getByRole('button', { name: 'Start review' }).click();
  await expect(rp.getByText('In progress', { exact: true }).first()).toBeVisible();
  await answerAll(rp);
  await rp.getByRole('button', { name: 'Submit my solve' }).click();
  await expect(rp.getByText(/agreed with/)).toBeVisible();
  if (blocking) {
    await rp.getByRole('button', { name: 'Add', exact: true }).click();
    await rp.getByLabel('Severity').selectOption('blocking');
    await rp.getByLabel('What did you find?').fill(blocking);
    await rp.getByRole('dialog').getByRole('button', { name: 'Save finding' }).click();
    await expect(rp.getByRole('list', { name: 'Your findings' })).toContainText('Blocks approval');
  }
  await rp.getByRole('button', { name: 'Submit review' }).first().click();
  await rp.getByRole('dialog').getByRole('button', { name: 'Submit review' }).click();
  await expect(
    rp.getByText(blocking ? /returned with findings/ : /complete, no blocking findings/),
  ).toBeVisible();
}

async function openReleases(page: Page) {
  await page
    .getByRole('navigation', { name: 'Studio navigation' })
    .getByRole('link', { name: 'Releases' })
    .click();
  await expect(page.getByRole('heading', { name: 'Release history' })).toBeVisible();
}
const env = (page: Page, name: string) => page.getByRole('region', { name: `${name} environment` });

test.describe('Studio release management', () => {
  test('two staff take a version from draft through blind review, approval, staging and production; learners receive it; withdrawal and rollback keep history', async ({
    page,
    browser,
    staff,
    request,
  }) => {
    // Two blind solves of every main-bank question, then four people's sessions.
    test.setTimeout(300_000);
    const people = {
      author: await staff('author'),
      reviewer: await staff('reviewer'),
      publisher: await staff('editor'),
      promoter: await staff('editor'),
    };

    // 1–2. The author drafts from the live unit and submits it.
    await signInUi(page, people.author);
    await page
      .getByRole('navigation', { name: 'Studio navigation' })
      .getByRole('link', { name: 'Authoring' })
      .click();
    await page.getByRole('button', { name: 'New draft from a version' }).click();
    await page.getByLabel('Why this draft?').fill('e2e: release lifecycle');
    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('region', { name: 'Editor' })).toBeVisible();
    const first = await submit(page);

    // 3–4. A different person solves it blind and returns it with a blocking finding.
    const rc = await browser.newContext();
    const rp = await rc.newPage();
    await rp.goto('/');
    await signInUi(rp, people.reviewer);
    await review(rp, first, 'Question Q1.1 should name the general form.');

    // 5. The author addresses the finding in a new draft and submits that.
    await goInApp(page, '/studio/authoring');
    await goInApp(page, `/studio/authoring/mathematics/${first}`);
    await page.getByRole('button', { name: 'Edit as new draft' }).click();
    await page.getByLabel('Jump to').selectOption('item:Q1.1');
    await page
      .getByRole('textbox', { name: 'Question stem' })
      .fill('Which equation is quadratic? Compare each with the general form $ax^2 + bx + c = 0$.');
    await page.getByRole('button', { name: 'Save draft' }).first().click();
    await page.getByLabel('What changed?').fill('Name the general form in Q1.1');
    await page.getByRole('dialog').getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const second = await submit(page);
    expect(second).not.toBe(first);

    // 6. A clean independent review, and the reviewer approves.
    await review(rp, second, null);
    const approval = rp.getByRole('region', { name: 'Approval' });
    await approval.getByRole('button', { name: 'Approve version' }).click();
    await rp.getByLabel('Reason for approval').fill('e2e: finding addressed, clean solve');
    await rp.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(rp.getByText('Approved. It can now be published.')).toBeVisible();
    await rc.close();

    // The author can see releases but has no release actions.
    await openReleases(page);
    await expect(page.getByText(/need the publish permission/)).toBeVisible();
    await expect(
      page.getByRole('button', { name: /publish…|Promote|Withdraw|Roll back/ }),
    ).toHaveCount(0);

    // 7. An editor who did not write it publishes it to staging, after the server's check.
    const pc = await browser.newContext();
    const pp = await pc.newPage();
    await pp.goto('/');
    await signInUi(pp, people.publisher);
    await openReleases(pp);
    const beforeProduction = await served(request);
    const row = pp.getByRole('listitem').filter({ has: pp.locator(`a[href$="/${second}"]`) });
    await row.getByRole('button', { name: 'Check and publish…' }).click();
    const pub = pp.getByRole('dialog', { name: 'Publish to staging' });
    await expect(pub).toContainText('Ready for learners');
    await expect(pub).toContainText('1 complete of 1 submitted');
    await pub.getByLabel('Reason').fill('e2e: release candidate');
    await pub.getByRole('button', { name: 'Publish to staging' }).click();
    const published = pp.getByText(/as release #\d+/);
    await expect(published).toBeVisible();
    const seq = Number(/#(\d+)/.exec((await published.textContent()) ?? '')![1]);
    await expect(env(pp, 'Staging')).toContainText(`Release #${seq}`);
    // Publishing never moves production.
    expect((await served(request)).release.id).toBe(beforeProduction.release.id);
    await pc.close();

    // 8. A second editor promotes it to production.
    const mc = await browser.newContext();
    const mp = await mc.newPage();
    await mp.goto('/');
    await signInUi(mp, people.promoter);
    await openReleases(mp);
    await env(mp, 'Production')
      .getByRole('button', { name: `Promote #${seq}…` })
      .click();
    const promote = mp.getByRole('dialog', { name: `Promote #${seq} to production?` });
    await promote.getByLabel('Reason').fill('e2e: staging smoke test passed');
    await promote.getByRole('checkbox').check();
    await promote.getByRole('button', { name: 'Promote' }).click();
    await expect(mp.getByText(`Promoted release #${seq} to production.`)).toBeVisible();
    await expect(env(mp, 'Production')).toContainText(`Release #${seq}`);

    // 9. Learners receive exactly that release.
    const live = (await served(request)).release;
    expect(live).toMatchObject({ sequence: seq, environment: 'production' });
    await expect(mp.getByRole('list', { name: /Environment changes/ })).toContainText(
      'e2e: staging smoke test passed',
    );

    // 10. Production is rolled back to the older release: a new, higher-numbered release restores it.
    await env(mp, 'Production').getByRole('button', { name: 'Roll back production…' }).click();
    const rb = mp.getByRole('dialog', { name: 'Roll back production' });
    await expect(rb).toContainText('Earlier releases are kept exactly as they are');
    await rb.getByRole('radio').first().check();
    await rb.getByLabel('Reason').fill('e2e: restore the earlier content');
    await rb.getByRole('checkbox', { name: /I understand/ }).check();
    await rb.getByRole('button', { name: /^Create release #/ }).click();
    const restored = mp.getByText(/Created release #\d+, restoring #\d+/);
    await expect(restored).toBeVisible();
    const newSeq = Number(/#(\d+)/.exec((await restored.textContent()) ?? '')![1]);
    expect(newSeq).toBeGreaterThan(seq);
    const back = (await served(request)).release;
    expect(back.sequence).toBe(newSeq);
    await expect(env(mp, 'Production')).toContainText(`Release #${newSeq}`);

    // 11. The version is withdrawn: its releases are retired, staging falls back through a new release, production
    // (now serving the restored content) is unchanged, and nothing is deleted from the history.
    const rows = await mp.getByRole('table').getByRole('row').count();
    const published2 = mp
      .getByRole('listitem')
      .filter({ has: mp.locator(`a[href$="/${second}"]`) });
    await published2.getByRole('button', { name: 'Withdraw…' }).click();
    const wd = mp.getByRole('dialog', { name: /^Withdraw / });
    await expect(wd).toContainText('It is live in staging');
    await wd.getByLabel('Reason').fill('e2e: wrong key found after release');
    await wd.getByRole('checkbox').check();
    await wd.getByRole('button', { name: 'Withdraw version' }).click();
    await expect(mp.getByText(/^Withdrew /)).toBeVisible();
    expect((await served(request)).release.id).toBe(back.id);
    expect(
      (
        await request.get(
          `${API}/v1/content/mathematics/${UNIT}/releases/${live.id}/files/unit.json`,
        )
      ).status(),
    ).toBe(410);
    await expect(mp.getByRole('table')).toContainText('Withdrawn');
    await expect(env(mp, 'Staging')).not.toContainText(`Release #${seq}`);
    expect(await mp.getByRole('table').getByRole('row').count()).toBeGreaterThan(rows);

    await mc.close();

    // 12. The audit log records every step, with the reasons given.
    const audit = async (q: string) =>
      (
        (await (
          await request.get(`${API}/v1/console/audit?${q}`, {
            headers: { authorization: `Bearer ${adminToken()}` },
          })
        ).json()) as {
          events: { action: string; reason: string | null; metadata: Record<string, unknown> }[];
        }
      ).events;
    const steps = (await audit(`targetId=${second}&limit=50`)).map((e) => e.action);
    for (const a of [
      'content.version.created',
      'content.version.submit',
      'content.version.approve',
      'content.version.publish',
      'content.version.withdraw',
    ])
      expect(steps, a).toContain(a);
    expect((await audit(`targetId=${first}&limit=50`)).map((e) => e.action)).toContain(
      'content.review.submitted',
    );
    const moves = await audit('action=content.pointer.moved&limit=20');
    expect(moves.map((m) => m.metadata['cause'])).toEqual(
      expect.arrayContaining(['publish', 'promote', 'withdraw', 'rollback']),
    );
    expect(moves.find((m) => m.metadata['cause'] === 'promote')?.reason).toBe(
      'e2e: staging smoke test passed',
    );
  });
});
