import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { examSaved } from './helpers';

/** Answers whatever question is on screen: the first choice, or a number for a typed answer. */
async function answer(page: Page, scope = page.locator('main')) {
  // A person takes more than a moment to read a question; the server ignores implausibly fast answers.
  await page.waitForTimeout(700);
  const radio = scope.getByRole('radio').first();
  if (await radio.count()) await radio.check({ force: true });
  else await scope.locator('input[type="text"]').first().fill('3');
}

async function practise(page: Page, questions: number) {
  await page.goto('/app/#/practise/QE2');
  await page.getByRole('button', { name: 'Start session' }).click();
  for (let i = 0; i < questions; i += 1) {
    await answer(page);
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expect(page.getByRole('status').first()).toBeVisible();
    if (i < questions - 1) await page.getByRole('button', { name: 'Next question' }).click();
  }
}

test.describe('learner journeys on the real API', () => {
  test('Learn: open the unit, read a lesson with rendered maths, and continue it from the dashboard', async ({
    page,
  }) => {
    await page.goto('/app/#/learn');
    await expect(page.getByRole('heading', { level: 1, name: 'Mathematics' })).toBeVisible({
      timeout: 30_000,
    });
    await page
      .getByRole('link', { name: /Quadratic Equations/ })
      .first()
      .click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Quadratic Equations' }),
    ).toBeVisible();
    await page.goto('/app/#/learn/QE1');
    await expect(page.locator('.katex').first()).toBeVisible();
    await page.goto('/app/#/');
    await expect(page.getByRole('region', { name: 'Continue learning' })).toBeVisible();
  });

  test('Subjects: the subject is shown, the switcher lists it, and Explore opens it', async ({
    page,
  }) => {
    await page.goto('/app/#/');
    await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await page.locator('.switcher-btn:visible').first().click();
    await expect(page.getByRole('menuitemradio', { name: /Mathematics/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(page.locator('.switcher-menu')).toHaveCount(0);
    await page.goto('/app/#/subjects');
    await expect(page.getByRole('heading', { level: 1, name: 'Subjects' })).toBeVisible();
    await page
      .getByRole('link', { name: /Mathematics/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Mathematics' })).toBeVisible();
  });

  test('Practise: a session gives server-verified progress that the dashboard and Progress page show', async ({
    page,
  }) => {
    await page.goto('/app/#/');
    await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await practise(page, 2);
    await page.goto('/app/#/progress');
    const row = page.locator('.tbl-row', { hasText: 'QE2' });
    await expect(row).toContainText(/2 verified/, { timeout: 30_000 });
  });

  test('Exam: a paper has no feedback while running, survives a refresh, and shows results after submission', async ({
    page,
  }) => {
    await page.goto('/app/#/exam');
    await page.getByRole('button', { name: 'Start mock paper' }).click();
    await expect(page.getByRole('timer')).toBeVisible();
    await answer(page);
    await expect(page.locator('.opt.right, .opt.wrong, .feedback')).toHaveCount(0);
    await page.getByRole('button', { name: /Next/ }).click();
    await examSaved(page, 1);
    await page.reload();
    await expect(page.getByRole('timer')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.q-meta')).toContainText('Question 2 of');
    await page.getByRole('button', { name: 'Submit exam' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Submit exam' }).click();
    await expect(page.getByLabel(/of 8 correct/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'By objective' })).toBeVisible();
  });

  test('Offline: practice is queued while offline, shown as waiting, and synced and verified on reconnect', async ({
    page,
    context,
  }) => {
    await page.goto('/app/#/');
    await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
      timeout: 30_000,
    });
    await page.goto('/app/#/practise/QE3');
    await page.getByRole('button', { name: 'Start session' }).click();
    await expect(page.getByRole('button', { name: 'Check answer' })).toBeVisible();
    await context.setOffline(true);
    await answer(page);
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expect(page.getByRole('status').first()).toBeVisible();
    await page.evaluate(() => (window.location.hash = '#/'));
    await expect(page.getByText(/1 answer waiting to sync/)).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText(/waiting to sync/)).toHaveCount(0, { timeout: 30_000 });
  });
});

test.describe('responsive layouts', () => {
  for (const [name, width, height] of [
    ['desktop', 1360, 900],
    ['compact', 1024, 768],
    ['tablet', 820, 1100],
    ['mobile', 390, 844],
  ] as const) {
    test(`${name}: main screens fit without sideways scrolling and keep navigation reachable`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      for (const hash of ['#/', '#/learn', '#/practise', '#/exam', '#/progress', '#/learn/QE1']) {
        await page.goto(`/app/${hash}`);
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({
          timeout: 30_000,
        });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `${hash} overflows at ${width}px`).toBeLessThanOrEqual(1);
      }
      await page.goto('/app/#/exam');
      await page.getByRole('button', { name: 'Start mock paper' }).click();
      await expect(page.getByRole('timer')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(1);
      if (width < 960) {
        await page.getByRole('button', { name: /^Questions/ }).click();
        await expect(
          page
            .getByRole('dialog', { name: 'Question palette' })
            .getByRole('button', { name: 'Submit exam' }),
        ).toBeVisible();
      } else {
        await expect(page.getByRole('button', { name: 'Submit exam' }).first()).toBeVisible();
      }
    });
  }
});
