import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, goInApp, signInUi, test } from './fixtures';

const unitDir = join(process.cwd(), '../../content/mathematics/quadratic-equations');
const read = (f: string) => JSON.parse(readFileSync(join(unitDir, f), 'utf8'));
const goldenJson = () =>
  JSON.stringify({
    unit: read('unit.json'),
    items: read('items.json'),
    lessons: read('lessons.json'),
    workedExamples: read('worked-examples.json'),
    misconceptions: read('misconceptions.json'),
  });

async function openAuthoring(page: Page) {
  await page
    .getByRole('navigation', { name: 'Studio navigation' })
    .getByRole('link', { name: 'Authoring' })
    .click();
  await expect(page.getByRole('heading', { name: 'Authoring' })).toBeVisible();
}

async function newDraftFromSeed(page: Page, reason: string) {
  await expect(page.getByRole('heading', { name: 'Quadratic equations' })).toBeVisible();
  await page.getByRole('button', { name: 'New draft from a version' }).click();
  await page.getByLabel('Why this draft?').fill(reason);
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('region', { name: 'Editor' })).toBeVisible();
}

async function save(page: Page, reason: string) {
  await page.getByRole('button', { name: 'Save draft' }).first().click();
  await page.getByLabel('What changed?').fill(reason);
  await page.getByRole('dialog').getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test.describe('Studio version management', () => {
  test('lists the unit and its versions, then opens one read-only with its checks', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('author'));
    await openAuthoring(page);
    await expect(page.getByRole('navigation', { name: 'Units' })).toContainText(
      'Quadratic equations',
    );
    const versions = page.getByRole('list', { name: 'Versions' });
    await expect(versions.getByText('Published').first()).toBeVisible();
    // The seeded, published version: other tests (and the other browser project) add drafts to the same server.
    await versions
      .getByRole('listitem')
      .filter({ hasText: 'Published' })
      .first()
      .getByRole('link')
      .click();
    await expect(page.getByText(/cannot be changed/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit as new draft' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Validation results' })).toContainText(
      'Every server check passed',
    );
  });

  test('creates a draft, edits a question with maths, saves it, and submits it for review', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('author'));
    await openAuthoring(page);
    await newDraftFromSeed(page, 'e2e draft from the golden unit');

    await page.getByLabel('Jump to').selectOption('item:Q1.1');
    const stem = page.getByRole('textbox', { name: 'Question stem' });
    await stem.fill('Which of these is a quadratic equation? Use $ax^2 + bx + c = 0$.');
    await expect(page.getByTestId('preview-item').locator('.katex').first()).toBeVisible();
    await expect(page.getByText('unsaved changes')).toBeVisible();

    // The maths toolbar inserts notation and wraps it in $ signs for you.
    await stem.fill('');
    await page
      .getByRole('toolbar', { name: 'Maths tools for Question stem' })
      .getByRole('button', { name: 'Fraction' })
      .click();
    await expect(stem).toHaveValue('$\\frac{a}{b}$');

    await stem.fill('Which of these equations is quadratic?');
    await save(page, 'tidy the stem wording');
    await expect(page.getByText('unsaved changes')).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Validation results' })).toContainText(
      'Every server check passed',
    );

    await page.getByRole('button', { name: 'Submit for review' }).first().click();
    await page.getByLabel('Note for the reviewer').fill('ready for a second pair of eyes');
    await page.getByRole('dialog').getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText(/is in review and cannot be changed/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit as new draft' })).toBeVisible();
  });

  test('a wrong answer key is caught by the server, located, and blocks submission', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('author'));
    await openAuthoring(page);
    await newDraftFromSeed(page, 'e2e: break the key on purpose');

    await page.getByLabel('Jump to').selectOption('item:Q1.1');
    // Option A is wrong; make it the key.
    await page.getByRole('radio').first().check();
    await save(page, 'move the key to option A');

    const checks = page.getByRole('list', { name: 'Validation results' });
    await expect(checks.locator('[data-source="server"]').first()).toContainText('Question Q1.1');
    await expect(page.getByRole('button', { name: 'Submit for review' }).first()).toBeDisabled();

    // The problem is a link to the place to fix it.
    await checks
      .getByRole('button', { name: /Question Q1\.1/ })
      .first()
      .click();
    await expect(page.getByRole('region', { name: 'Editor' })).toContainText('Q1.1');
  });

  test('imports the golden unit JSON as a new draft and reports a malformed document with locations', async ({
    page,
    staff,
  }) => {
    await signInUi(page, await staff('author'));
    await openAuthoring(page);
    await page.getByRole('button', { name: 'Import unit JSON' }).click();
    await page.getByLabel('Why this draft?').fill('e2e import of the golden unit');
    await page.getByRole('textbox', { name: 'Unit JSON' }).fill('{ not json');
    await page.getByRole('dialog').getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('alert')).toContainText('not valid JSON');

    const broken = JSON.parse(goldenJson());
    broken.items[2].difficulty = 'impossible';
    await page.getByRole('textbox', { name: 'Unit JSON' }).fill(JSON.stringify(broken));
    await page.getByRole('dialog').getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('list', { name: 'Problems with this document' })).toContainText(
      `Question ${broken.items[2].id}`,
    );

    await page.getByRole('textbox', { name: 'Unit JSON' }).fill(goldenJson());
    await page.getByRole('dialog').getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('region', { name: 'Editor' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Validation results' })).toContainText(
      'Every server check passed',
    );
  });

  test('leaving with unsaved edits asks first', async ({ page, staff }) => {
    await signInUi(page, await staff('author'));
    await openAuthoring(page);
    await newDraftFromSeed(page, 'e2e guard test draft');
    await page.getByLabel('Jump to').selectOption('item:Q1.1');
    await page.getByRole('textbox', { name: 'Question stem' }).fill('changed');
    await page
      .getByRole('navigation', { name: 'Studio navigation' })
      .getByRole('link', { name: 'Overview' })
      .click();
    await expect(page.getByRole('dialog', { name: 'Leave without saving?' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByRole('textbox', { name: 'Question stem' })).toHaveValue('changed');
  });
});

test('on a wide screen the outline is a tree and selecting a part opens its editor', async ({
  page,
  staff,
}) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await signInUi(page, await staff('author'));
  await openAuthoring(page);
  await newDraftFromSeed(page, 'e2e outline test draft');
  const outline = page.getByRole('navigation', { name: 'Outline' });
  await expect(outline).toBeVisible();
  await outline.getByRole('button', { name: 'Q1.2' }).click();
  await expect(page.getByRole('button', { name: 'Q1.2' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('textbox', { name: 'Question stem' })).not.toHaveValue('');
  await outline.getByRole('button', { name: /Lessons/ }).click();
});

test('a reviewer is refused the authoring workspace', async ({ page, staff }) => {
  await signInUi(page, await staff('reviewer'));
  await page.evaluate(() => {
    window.history.pushState(
      {},
      '',
      '/studio/authoring/mathematics/00000000-0000-4000-8000-000000000000',
    );
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(
    page.getByRole('heading', { name: "You don't have access to this area" }),
  ).toBeVisible();
});

test('a version in review keeps its source from everyone but its author, and the editor is told why', async ({
  page,
  browser,
  staff,
}) => {
  await signInUi(page, await staff('author'));
  await openAuthoring(page);
  await newDraftFromSeed(page, 'e2e: a draft that goes to review');
  const path = new URL(page.url()).pathname;
  await page.getByRole('button', { name: 'Submit for review' }).first().click();
  await page.getByLabel('Note for the reviewer').fill('ready for review');
  await page.getByRole('dialog').getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText(/is in review and cannot be changed/)).toBeVisible();

  // An editor holds both content.edit and content.review, and still cannot open the source.
  const other = await browser.newContext();
  const editorPage = await other.newPage();
  await editorPage.goto('/');
  await signInUi(editorPage, await staff('editor'));
  await goInApp(editorPage, path);
  await expect(
    editorPage.getByRole('heading', { name: 'Source withheld during review' }),
  ).toBeVisible();
  await expect(editorPage.getByRole('region', { name: 'Editor' })).toHaveCount(0);
  await expect(editorPage.locator('body')).not.toContainText('correctChoiceId');
  await other.close();

  // The author's own page still shows the version.
  await expect(page.getByText(/is in review and cannot be changed/)).toBeVisible();
});
