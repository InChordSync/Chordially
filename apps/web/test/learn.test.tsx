import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { LEARNER_KEY } from '../src/lib/learner';
import type { LearnerState } from '../src/lib/learner';
import { answerOnScreen, mount, newState } from './helpers';
import { file } from './fake-network';

const unit = file('unit');
const UNIT = '#/learn/u/mathematics.quadratic-equations';
const steps = () => screen.getByRole('navigation', { name: 'Lesson steps' });
const goTo = async (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) =>
  user.click(within(steps()).getByRole('link', { name }));

describe('L4 Learn: browsing', () => {
  it('opens Mathematics, then the unit, with every objective and its lesson state', async () => {
    const user = userEvent.setup();
    await mount(newState(), '#/learn');
    expect(await screen.findByRole('heading', { name: 'Mathematics' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /Quadratic Equations/ }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Quadratic Equations' }),
    ).toBeInTheDocument();
    for (const o of unit.objectives)
      expect(screen.getByText(o.id, { selector: '.code' })).toBeInTheDocument();
    expect(screen.getAllByText(/^Lesson not started/)).toHaveLength(unit.lessons.length);
    expect(unit.lessons).toHaveLength(unit.objectives.length);
    expect(screen.getByRole('link', { name: 'Start learning' })).toHaveAttribute(
      'href',
      '#/learn/QE1',
    );
  });

  it('shows a clear not-found state for an unknown unit and an unknown lesson', async () => {
    await mount(newState(), '#/learn/u/nope');
    expect(
      await screen.findByRole('heading', { name: /That unit could not be found/ }),
    ).toBeInTheDocument();
    await mount(newState(), '#/learn/QE99');
    expect(
      await screen.findByRole('heading', { name: /That lesson could not be found/ }),
    ).toBeInTheDocument();
  });

  it('shows a loading state, then an error with a way to retry when no content can be loaded', async () => {
    const state = newState();
    state.online = false;
    await mount(state, '#/learn');
    expect(screen.getByText(/Loading your lessons/)).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Could not start' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('L4 Learn: a lesson', () => {
  it('moves through the steps with Continue, Back and the step list, and saves the place', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/learn/QE1');
    const title = await screen.findByRole('heading', { level: 1 });
    expect(title).toHaveTextContent(unit.lessons[0].title);
    expect(screen.getByRole('button', { name: /Back/ })).toBeDisabled();
    const total = screen.getAllByText(/^Step 1 of \d+$/)[0]!.textContent!.match(/of (\d+)/)![1]!;
    await user.click(screen.getByRole('button', { name: /Continue/ }));
    expect(screen.getAllByText(`Step 2 of ${total}`).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /Back/ }));
    expect(screen.getAllByText(`Step 1 of ${total}`).length).toBeGreaterThan(0);
    await goTo(user, 'Big idea');
    await waitFor(async () => {
      const saved = (await store.get<LearnerState>(LEARNER_KEY))!;
      expect(saved.lastLesson).toBe('QE1');
      expect(saved.lessons['QE1']!.step).toBe(2);
      expect(saved.lessons['QE1']!.stepsDone.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('renders mathematics as typeset notation, not as source text', async () => {
    const user = userEvent.setup();
    await mount(newState(), '#/learn/QE2');
    await screen.findByRole('heading', { level: 1 });
    await goTo(user, 'Notation');
    const article = screen.getByRole('article');
    expect(article.querySelectorAll('.katex').length).toBeGreaterThan(0);
    expect(article.textContent).not.toMatch(/\\frac|\\\(|\$\$/);
  });

  it('reveals a worked example one step at a time, and a "your turn" example only after trying', async () => {
    const user = userEvent.setup();
    await mount(newState(), '#/learn/QE2');
    await screen.findByRole('heading', { level: 1 });
    await goTo(user, /Worked example WE2\.1/);
    const example = screen.getByRole('region', { name: 'Worked example WE2.1' });
    const shown = () => example.querySelectorAll('.wstep').length;
    expect(shown()).toBe(1);
    await user.click(within(example).getByRole('button', { name: /Show step 2/ }));
    expect(shown()).toBe(2);
    await user.click(within(example).getByRole('button', { name: /Show all steps/ }));
    expect(within(example).queryByRole('button', { name: /Show step/ })).not.toBeInTheDocument();

    await goTo(user, /Your turn: WE2\.3/);
    const turn = screen.getByRole('region', { name: 'Worked example WE2.3' });
    expect(turn.querySelectorAll('.wstep')).toHaveLength(0);
    await user.click(within(turn).getByRole('button', { name: /I have tried it/ }));
    expect(turn.querySelectorAll('.wstep')).toHaveLength(1);
  });
});

describe('L4 Learn: checkpoints, completion and resume', () => {
  const checks = unit.lessons[0].checkItemIds as string[];

  it('gives immediate explanatory feedback, records learn evidence, and offers a retry marked assisted', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/learn/QE1');
    await screen.findByRole('heading', { level: 1 });
    await goTo(user, 'Check your understanding');
    const form = screen.getByRole('form', { name: 'Check 1' });
    await answerOnScreen(user, checks[0]!, false, form);
    await user.click(within(form).getByRole('button', { name: 'Check' }));
    expect(await within(form).findByText('Not quite')).toBeInTheDocument();
    await waitFor(async () => {
      const ev = await store.allEvidence();
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({
        mode: 'learn',
        itemId: checks[0],
        assisted: false,
        correct: false,
      });
    });
    await user.click(within(form).getByRole('button', { name: /Try again/ }));
    await answerOnScreen(user, checks[0]!, true, form);
    await user.click(within(form).getByRole('button', { name: 'Check' }));
    expect(await within(form).findByText('Correct')).toBeInTheDocument();
    await waitFor(async () => {
      const ev = await store.allEvidence();
      expect(ev).toHaveLength(2);
      expect(ev[1]).toMatchObject({ itemId: checks[0], assisted: true, correct: true });
    });
  });

  it('cannot finish until the checks are answered; finishing is saved and shown on the unit page', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/learn/QE1');
    await screen.findByRole('heading', { level: 1 });
    await goTo(user, /Summary/);
    expect(screen.getByRole('button', { name: 'Finish lesson' })).toBeDisabled();
    await goTo(user, 'Check your understanding');
    for (const [i, id] of checks.entries()) {
      const form = screen.getByRole('form', { name: `Check ${i + 1}` });
      await answerOnScreen(user, id, true, form);
      await user.click(within(form).getByRole('button', { name: 'Check' }));
      await within(form).findByText('Correct');
    }
    await goTo(user, /Summary/);
    await user.click(screen.getByRole('button', { name: 'Finish lesson' }));
    expect(await screen.findByText('Lesson finished')).toBeInTheDocument();
    await waitFor(async () =>
      expect(
        (await store.get<LearnerState>(LEARNER_KEY))!.lessons['QE1']!.completedAt,
      ).toBeTruthy(),
    );
    window.location.hash = UNIT;
    await screen.findByRole('heading', { level: 1, name: 'Quadratic Equations' });
    expect(screen.getByText('Lesson finished')).toBeInTheDocument();
  });

  it('resumes on the step the learner left, and shows Continue learning on Learn and Home', async () => {
    const state = newState();
    const first = await mount(state, '#/learn/QE3');
    const user = userEvent.setup();
    await screen.findByRole('heading', { level: 1 });
    await goTo(user, 'Intuition');
    await waitFor(async () =>
      expect((await first.store.get<LearnerState>(LEARNER_KEY))!.lessons['QE3']!.step).toBe(3),
    );
    first.unmount();
    // A new visit on the same device database: the lesson opens where it was left.
    const second = await mount(state, '#/learn/QE3', first.store);
    const heading = await second.findByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Intuition');
    window.location.hash = '#/learn';
    const card = await screen.findByRole('region', { name: 'Continue learning' });
    expect(within(card).getByText(/You were on step 4 of/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Continue lesson/ })).toHaveAttribute(
      'href',
      '#/learn/QE3',
    );
  });

  it('answers recorded earlier are shown again when the lesson is reopened', async () => {
    const state = newState();
    const user = userEvent.setup();
    const first = await mount(state, '#/learn/QE1');
    await screen.findByRole('heading', { level: 1 });
    await goTo(user, 'Check your understanding');
    const form = screen.getByRole('form', { name: 'Check 1' });
    await answerOnScreen(user, checks[0]!, true, form);
    await user.click(within(form).getByRole('button', { name: 'Check' }));
    await within(form).findByText('Correct');
    first.unmount();
    await mount(state, '#/learn/QE1', first.store);
    await screen.findByRole('heading', { level: 1 });
    await goTo(user, 'Check your understanding');
    const again = screen.getByRole('form', { name: 'Check 1' });
    expect(await within(again).findByText('Correct')).toBeInTheDocument();
    expect(within(again).queryByRole('button', { name: 'Check' })).not.toBeInTheDocument();
  });
});
