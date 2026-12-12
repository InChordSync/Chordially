import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, goInApp, signInUi, test } from './fixtures';

const unitDir = join(process.cwd(), '../../content/mathematics/quadratic-equations');
const items = JSON.parse(readFileSync(join(unitDir, 'items.json'), 'utf8')) as {
  id: string;
  bank: string;
  responseType: string;
  choices?: { id: string; correct: boolean }[];
  accepted?: { value: number }[];
}[];
const main = items.filter((i) => i.bank === 'main');

/** The author drafts from the seeded unit, saves and submits it, and returns the workspace path. */
async function submitDraft(page: Page, note: string) {
  await page
    .getByRole('navigation', { name: 'Studio navigation' })
    .getByRole('link', { name: 'Authoring' })
    .click();
  await expect(page.getByRole('heading', { name: 'Quadratic equations' })).toBeVisible();
  await page.getByRole('button', { name: 'New draft from a version' }).click();
  await page.getByLabel('Why this draft?').fill(note);
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('region', { name: 'Editor' })).toBeVisible();
  const path = new URL(page.url()).pathname;
  await page.getByRole('button', { name: 'Submit for review' }).first().click();
  await page.getByLabel('Note for the reviewer').fill('ready for review');
  await page.getByRole('dialog').getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText(/is in review and cannot be changed/)).toBeVisible();
  return { path, versionId: path.split('/').pop() as string };
}

/** Answers every question as the golden unit's author intended; the reviewer's screen never shows the key. */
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

test.describe('Studio blind review', () => {
  // Each blind solve answers every main-bank question (76 since the L9 bank extension), some tests solve twice.
  test.slow();
  test('a reviewer solves blind, records findings, submits, and the author sees the feedback', async ({
    page,
    browser,
    staff,
  }) => {
    await signInUi(page, await staff('author'));
    const { path, versionId } = await submitDraft(page, 'e2e: a draft for blind review');

    const rev = await browser.newContext();
    const rp = await rev.newPage();
    const seen: { url: string; body: string }[] = [];
    rp.on('response', async (r) => {
      if (r.url().includes('/v1/studio/'))
        seen.push({ url: r.url(), body: await r.text().catch(() => '') });
    });
    await rp.goto('/');
    await signInUi(rp, await staff('reviewer'));
    await rp
      .getByRole('navigation', { name: 'Studio navigation' })
      .getByRole('link', { name: 'Review' })
      .click();
    const row = rp.getByRole('list', { name: 'Review queue' }).getByRole('listitem').first();
    await expect(row).toContainText('Not started');
    await row.getByRole('link', { name: 'Start review' }).click();
    await expect(rp.getByRole('heading', { name: /Solve it without seeing/ })).toBeVisible();

    // Nothing on the screen or in what it received names a key.
    await rp.getByRole('button', { name: 'Start review' }).click();
    await expect(rp.getByText('In progress', { exact: true }).first()).toBeVisible();
    await answerAll(rp);
    await rp.getByRole('button', { name: 'Submit my solve' }).click();
    await expect(rp.getByText(/agreed with/)).toBeVisible();
    await expect(rp.getByText('Differs from the key')).toHaveCount(0);

    await rp.getByTestId('blind-item').first().getByRole('button', { name: 'Add finding' }).click();
    await rp
      .getByLabel('What did you find?')
      .fill('The wording of this question could be tighter.');
    await rp.getByLabel('Severity').selectOption('minor');
    await rp.getByRole('dialog').getByRole('button', { name: 'Save finding' }).click();
    await expect(rp.getByRole('list', { name: 'Your findings' })).toContainText('tighter');
    await rp.getByRole('button', { name: 'Add', exact: true }).click();
    await rp.getByLabel(/Private note/).check();
    await rp.getByLabel('What did you find?').fill('PRIVATE-REVIEWER-NOTE');
    await rp.getByRole('dialog').getByRole('button', { name: 'Save finding' }).click();
    await expect(rp.getByText('Private note', { exact: true })).toBeVisible();

    await rp.getByRole('button', { name: 'Submit review' }).first().click();
    await rp.getByRole('dialog').getByRole('button', { name: 'Submit review' }).click();
    await expect(rp.getByText(/complete, no blocking findings/)).toBeVisible();

    const wire = seen.map((s) => s.body).join('\n');
    for (const leak of ['correctChoiceId', '"accepted"', 'solutionHtml', '"correct"'])
      expect(wire, leak).not.toContain(leak);
    expect(seen.some((s) => s.url.includes('/source'))).toBe(false);
    await expect(rp.locator('body')).not.toContainText('correctChoiceId');

    // The author sees the outcome and the shared finding, never the private note.
    await goInApp(page, path);
    const panel = page.getByRole('region', { name: 'Review feedback' });
    await panel.getByRole('button', { name: 'Refresh' }).click();
    await expect(panel).toContainText('Complete');
    await expect(panel).toContainText('Reviewer 1');
    await expect(panel).toContainText('tighter');
    await expect(page.locator('body')).not.toContainText('PRIVATE-REVIEWER-NOTE');
    void versionId;
    await rev.close();
  });

  test('approval waits for a submitted review and is held by an open blocking finding', async ({
    page,
    browser,
    staff,
  }) => {
    // Two reviews, each a blind solve of all 76 questions: on the slower WebKit runner this needs more than test.slow() gives.
    test.setTimeout(240_000);
    await signInUi(page, await staff('author'));
    const blocked = await submitDraft(page, 'e2e: a draft with a blocking finding');
    const clean = await submitDraft(page, 'e2e: a draft that passes review');

    const rev = await browser.newContext();
    const rp = await rev.newPage();
    await rp.goto('/');
    await signInUi(rp, await staff('reviewer'));

    // Returned with a blocking finding: approval is not offered, and the panel says why.
    await goInApp(rp, `/studio/review/mathematics/${blocked.versionId}`);
    const approval = rp.getByRole('region', { name: 'Approval' });
    await expect(approval).toContainText('No reviewer has submitted a review');
    await rp.getByRole('button', { name: 'Start review' }).click();
    await expect(rp.getByText('In progress', { exact: true }).first()).toBeVisible();
    await answerAll(rp);
    await rp.getByRole('button', { name: 'Submit my solve' }).click();
    await expect(rp.getByText(/agreed with/)).toBeVisible();
    await rp.getByRole('button', { name: 'Add', exact: true }).click();
    await rp.getByLabel('Severity').selectOption('blocking');
    await rp.getByLabel('What did you find?').fill('Question one has two defensible answers.');
    await rp.getByRole('dialog').getByRole('button', { name: 'Save finding' }).click();
    await expect(rp.getByRole('list', { name: 'Your findings' })).toContainText('Blocks approval');
    await rp.getByRole('button', { name: 'Submit review' }).first().click();
    await rp.getByRole('dialog').getByRole('button', { name: 'Submit review' }).click();
    await expect(rp.getByText(/returned with findings/)).toBeVisible();
    await expect(approval).toContainText('blocking or major findings that are not resolved');
    await expect(approval.getByRole('button', { name: 'Approve version' })).toHaveCount(0);

    // The author sees the finding marked as blocking.
    await goInApp(page, blocked.path);
    const feedback = page.getByRole('region', { name: 'Review feedback' });
    await feedback.getByRole('button', { name: 'Refresh' }).click();
    await expect(feedback).toContainText('1 finding blocks approval of this version');
    await expect(feedback).toContainText('Blocks approval');

    // A clean review makes the version approvable, and approval is recorded by the server.
    await goInApp(rp, `/studio/review/mathematics/${clean.versionId}`);
    await rp.getByRole('button', { name: 'Start review' }).click();
    await expect(rp.getByText('In progress', { exact: true }).first()).toBeVisible();
    await answerAll(rp);
    await rp.getByRole('button', { name: 'Submit my solve' }).click();
    await expect(rp.getByText(/agreed with/)).toBeVisible();
    await rp.getByRole('button', { name: 'Submit review' }).first().click();
    await rp.getByRole('dialog').getByRole('button', { name: 'Submit review' }).click();
    await expect(rp.getByText(/complete, no blocking findings/)).toBeVisible();
    await expect(approval).toContainText('Ready to approve');
    await approval.getByRole('button', { name: 'Approve version' }).click();
    await rp.getByLabel('Reason for approval').fill('e2e: clean review and solve');
    await rp.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(rp.getByText('Approved. It can now be published.')).toBeVisible();
    await expect(approval).toContainText('approved');
    await rev.close();
  });

  test('an editor revokes an unpublished approval; the author continues with a new draft', async ({
    page,
    browser,
    staff,
  }) => {
    await signInUi(page, await staff('author'));
    const { path, versionId } = await submitDraft(page, 'e2e: a draft whose approval is revoked');

    // A reviewer approves it through the normal lifecycle.
    const rev = await browser.newContext();
    const rp = await rev.newPage();
    await rp.goto('/');
    await signInUi(rp, await staff('reviewer'));
    await goInApp(rp, `/studio/review/mathematics/${versionId}`);
    await rp.getByRole('button', { name: 'Start review' }).click();
    await expect(rp.getByText('In progress', { exact: true }).first()).toBeVisible();
    await answerAll(rp);
    await rp.getByRole('button', { name: 'Submit my solve' }).click();
    await expect(rp.getByText(/agreed with/)).toBeVisible();
    await rp.getByRole('button', { name: 'Submit review' }).first().click();
    await rp.getByRole('dialog').getByRole('button', { name: 'Submit review' }).click();
    const approval = rp.getByRole('region', { name: 'Approval' });
    await expect(approval).toContainText('Ready to approve');
    await approval.getByRole('button', { name: 'Approve version' }).click();
    await rp.getByLabel('Reason for approval').fill('e2e: approved for revocation');
    await rp.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(rp.getByText('Approved. It can now be published.')).toBeVisible();
    await rev.close();

    // An editor, not the author, revokes it from the version workspace.
    const ed = await browser.newContext();
    const ep = await ed.newPage();
    await ep.goto('/');
    await signInUi(ep, await staff('editor'));
    await goInApp(ep, path);
    await expect(ep.getByText('Approved, not yet published.')).toBeVisible();
    await ep.getByRole('button', { name: 'Revoke approval' }).click();
    const dialog = ep.getByRole('dialog', { name: 'Revoke approval' });
    await expect(dialog).toContainText('recorded as a revocation, not as a review decision');
    const confirm = dialog.getByRole('button', { name: 'Revoke approval' });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Reason for revoking').fill('e2e: this approval must not stand');
    await confirm.click();
    await expect(ep.getByRole('dialog', { name: 'Revoke approval' })).toHaveCount(0);
    await expect(ep.getByText('Approved, not yet published.')).toHaveCount(0);
    await expect(ep.getByText(/This version is\s+rejected/)).toBeVisible();
    await ed.close();

    // The author sees it rejected, and can only go on through a new draft.
    // The author's tab still shows the version as submitted; leaving and coming back reads it again.
    await goInApp(page, '/studio/authoring');
    await goInApp(page, path);
    await expect(page.getByText(/This version is\s+rejected/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revoke approval' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit as new draft' }).click();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeVisible();
  });

  test('an author cannot review their own version, even with the editor role', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('editor'));
    const { versionId } = await submitDraft(page, 'e2e: editor drafts and submits');
    await goInApp(page, `/studio/review/mathematics/${versionId}`);
    await expect(
      page.getByRole('heading', { name: 'You cannot review your own version' }),
    ).toBeVisible();
    await expect(page.getByTestId('blind-item')).toHaveCount(0);
    // Their own queue never lists it. Other people's versions may be waiting (earlier tests share the API), so the
    // queue is read once it has loaded, and checked for this version in particular.
    await goInApp(page, '/studio/review');
    await expect(
      page
        .getByRole('list', { name: 'Review queue' })
        .or(page.getByRole('heading', { name: 'Nothing is waiting for review' })),
    ).toBeVisible();
    await expect(page.locator(`a[href$="/${versionId}"]`)).toHaveCount(0);
  });

  test('an author-role user is refused the review screens', async ({ page, staff }) => {
    await signInUi(page, await staff('author'));
    await goInApp(page, '/studio/review');
    await expect(page.getByRole('heading', { name: 'Review queue' })).toHaveCount(0);
  });
});

for (const [name, width, height] of [
  ['desktop', 1360, 900],
  ['tablet', 820, 1180],
  ['mobile', 390, 844],
] as const) {
  test(`review queue and workspace never overflow horizontally at ${name} (${width}px)`, async ({
    page,
    browser,
    staff,
  }) => {
    await signInUi(page, await staff('author'));
    await submitDraft(page, 'e2e: responsive review check');
    const ctx = await browser.newContext({ viewport: { width, height } });
    const rp = await ctx.newPage();
    await rp.goto('/');
    await signInUi(rp, await staff('reviewer'));
    await goInApp(rp, '/studio/review');
    await expect(rp.getByRole('heading', { name: 'Review queue' })).toBeVisible();
    const overflow = () =>
      rp.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow(), 'queue overflows').toBeLessThanOrEqual(0);
    await rp.getByRole('link', { name: 'Start review' }).first().click();
    await expect(rp.getByTestId('blind-item').first()).toBeVisible();
    expect(await overflow(), 'workspace overflows').toBeLessThanOrEqual(0);
    await ctx.close();
  });
}
