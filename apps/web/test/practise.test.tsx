import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { LEARNER_KEY } from '../src/lib/learner';
import type { LearnerState } from '../src/lib/learner';
import { answerOnScreen, currentPracticeItem, items, keyOf, mount, newState } from './helpers';

type User = ReturnType<typeof userEvent.setup>;
const start = async (user: User) =>
  user.click(await screen.findByRole('button', { name: 'Start session' }));

const sessionSize = () =>
  Number(
    (document.querySelector('.topbar .num') as HTMLElement).textContent!.match(/of (\d+)/)![1],
  );

/** Answers the question on screen, checks it, and returns its item id. */
async function answerCurrent(
  user: User,
  store: Parameters<typeof currentPracticeItem>[0],
  correct: boolean,
) {
  const id = await currentPracticeItem(store);
  await answerOnScreen(user, id, correct);
  await user.click(screen.getByRole('button', { name: 'Check answer' }));
  await screen.findByRole('status');
  return id;
}

describe('L5 Practise: setup', () => {
  it('stands alone: a new learner picks a subject, unit and objective with no lesson done', async () => {
    await mount(newState(), '#/practise');
    expect(await screen.findByRole('heading', { level: 1, name: 'Practise' })).toBeInTheDocument();
    expect(screen.getByLabelText('Subject')).toHaveValue('mathematics');
    expect(screen.getByLabelText('Unit')).toHaveDisplayValue('Quadratic Equations');
    const objective = screen.getByLabelText('Objective');
    expect(within(objective).getAllByRole('option')).toHaveLength(8);
    expect(screen.getByRole('button', { name: 'Start session' })).toBeEnabled();
    expect(screen.getAllByText(/Not enough counted answers yet/).length).toBe(7);
  });

  it('preselects the objective from the link, and refuses an unknown one', async () => {
    await mount(newState(), '#/practise/QE3');
    expect(await screen.findByLabelText('Objective')).toHaveValue('QE3');
    await mount(newState(), '#/practise/QE99');
    expect(
      await screen.findByRole('heading', { name: /That objective could not be found/ }),
    ).toBeInTheDocument();
  });

  it('caps the session length at the questions an objective has', async () => {
    const user = userEvent.setup();
    await mount(newState(), '#/practise/QE1');
    await user.selectOptions(await screen.findByLabelText('Objective'), 'QE1');
    const available = items.filter((i) => i.objectiveId === 'QE1' && i.bank === 'main').length;
    expect(screen.getByText(new RegExp(`${available} questions? available`))).toBeInTheDocument();
    const sizes = within(screen.getByRole('group', { name: 'Number of questions' })).getAllByRole(
      'button',
    );
    for (const b of sizes) expect(Number(b.textContent)).toBeLessThanOrEqual(available);
  });
});

describe('L5 Practise: a session', () => {
  it('shows no answer, no correct marker and no solution before the learner answers', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/practise/QE2');
    await start(user);
    const id = await currentPracticeItem(store);
    await screen.findByRole('button', { name: 'Check answer' });
    const key = keyOf(id);
    expect(document.querySelector('.opt.right, .opt.wrong, .feedback')).toBeNull();
    expect(screen.queryByText(/Correct answer|Worked solution/)).not.toBeInTheDocument();
    if (key.responseType === 'multiple_choice')
      expect(document.body.innerHTML).not.toContain(`correctChoiceId`);
    // The page also never contains the item's worked solution text.
    if (key.solutionHtml)
      expect(document.body.innerHTML).not.toContain(key.solutionHtml.slice(0, 60));
  });

  it('marks on the device with explanatory feedback, records practise evidence, and sends no marks to the server', async () => {
    const user = userEvent.setup();
    const state = newState();
    state.bodies = [];
    const { store } = await mount(state, '#/practise/QE2');
    await start(user);
    const id = await answerCurrent(user, store, false);
    expect(within(screen.getByRole('status')).getByText('Not quite')).toBeInTheDocument();
    await waitFor(async () => {
      const ev = await store.allEvidence();
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({
        itemId: id,
        mode: 'practise',
        assisted: false,
        guessed: false,
      });
    });
    await waitFor(() => expect(state.bodies).toHaveLength(1));
    const sent = state.bodies![0]!;
    // The server marks for itself: nothing the device decided about correctness, scores or state leaves it.
    for (const field of ['correct', 'misconceptionId', 'synced', 'score', 'state', 'trust'])
      expect(sent).not.toHaveProperty(field);
    expect(sent).toMatchObject({ itemId: id, mode: 'practise' });
  });

  it('ties each answer to the content release the device holds', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/practise/QE2');
    await start(user);
    await answerCurrent(user, store, true);
    const { file } = await import('./fake-network');
    const [e] = await store.allEvidence();
    expect(e?.packVersion).toBe(file('manifest').packVersion);
    const learner = (await store.get<LearnerState>(LEARNER_KEY))!;
    expect(learner.practice[0]).toMatchObject({
      packVersion: file('manifest').packVersion,
      contentHash: file('manifest').contentHash,
    });
  });

  it('flags hints and guesses on the evidence, so they cannot count towards Mastered', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/practise/QE2');
    await start(user);
    await user.click(await screen.findByRole('button', { name: 'Show a hint' }));
    expect(screen.getByRole('note')).toHaveTextContent(/will not count towards Mastered/);
    await user.click(screen.getByLabelText('I am guessing'));
    await answerCurrent(user, store, true);
    await waitFor(async () =>
      expect((await store.allEvidence())[0]).toMatchObject({ assisted: true, guessed: true }),
    );
  });

  it('offers one retry after a mistake, recorded as assisted and left out of the score', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/practise/QE2');
    await start(user);
    const id = await answerCurrent(user, store, false);
    await user.click(screen.getByRole('button', { name: /Try again/ }));
    expect(screen.queryByText('Not quite')).not.toBeInTheDocument();
    await answerOnScreen(user, id, true);
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    await screen.findByText('Correct');
    expect(screen.getByText(/second try, so it does not count/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Try again/ })).not.toBeInTheDocument();
    await waitFor(async () => {
      const ev = await store.allEvidence();
      expect(ev).toHaveLength(2);
      expect(ev[0]).toMatchObject({ assisted: false, correct: false });
      expect(ev[1]).toMatchObject({ assisted: true, correct: true });
    });
    const learner = (await store.get<LearnerState>(LEARNER_KEY))!;
    expect(learner.practice[0]!.answers.map((a) => a.attempt)).toEqual([1, 2]);
  });

  it('recovers the same question after a refresh', async () => {
    const user = userEvent.setup();
    const state = newState();
    const first = await mount(state, '#/practise/QE2');
    await start(user);
    const id = await currentPracticeItem(first.store);
    await screen.findByRole('button', { name: 'Check answer' });
    first.unmount();
    await mount(state, '#/practise', first.store);
    expect(await screen.findByRole('button', { name: 'Check answer' })).toBeInTheDocument();
    expect(await currentPracticeItem(first.store)).toBe(id);
  });

  it('runs to the end, shows the score on first tries, and lets the learner redo mistakes', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/practise');
    await start(user);
    const outcomes = [true, false, true, false, true];
    for (const [i, ok] of outcomes.entries()) {
      await answerCurrent(user, store, ok);
      await user.click(
        screen.getByRole('button', {
          name: i === outcomes.length - 1 ? 'See results' : 'Next question',
        }),
      );
    }
    expect(await screen.findByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    expect(screen.getByLabelText('3 of 5 correct')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Review your mistakes' })).toBeInTheDocument();
    expect(document.querySelectorAll('.review-card')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Progress by objective' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Practise these again' }));
    await screen.findByRole('button', { name: 'Check answer' });
    const learner = (await store.get<LearnerState>(LEARNER_KEY))!;
    const redo = learner.practice.find((p) => !p.finishedAt)!;
    expect(redo.fixedItemIds).toHaveLength(2);
    expect(redo.size).toBe(2);
  });

  it('never repeats a question within a session while others remain', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/practise');
    await start(user);
    const seen: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      seen.push(await answerCurrent(user, store, true));
      await user.click(
        screen.getByRole('button', { name: i === 4 ? 'See results' : 'Next question' }),
      );
    }
    expect(new Set(seen).size).toBe(5);
  });
});

describe('L5 Practise: the server has the last word', () => {
  it("shows the server's marking when it differs from the device, and says when answers wait to sync", async () => {
    const user = userEvent.setup();
    const state = newState();
    state.online = true;
    // The server decides every answer was wrong and not countable, whatever the device said.
    state.verdict = () => ({
      serverCorrect: false,
      trust: 'X',
      eligibility: 'excluded',
      reasons: ['test'],
    });
    const { store } = await mount(state, '#/practise/QE1');
    await start(user);
    const size = sessionSize();
    for (let i = 0; i < size; i += 1) {
      await answerCurrent(user, store, true);
      await user.click(
        screen.getByRole('button', { name: i === size - 1 ? 'See results' : 'Next question' }),
      );
    }
    await screen.findByRole('heading', { name: /Session complete|A clean session/ });
    await waitFor(() =>
      expect(screen.getByLabelText(new RegExp(`^0 of ${size} correct`))).toBeInTheDocument(),
    );
    expect(screen.getAllByText(/Saved, not counted/).length).toBeGreaterThan(0);
  });

  it('keeps answers queued while offline, shows them as waiting, and settles once back online without duplicates', async () => {
    const user = userEvent.setup();
    const state = newState();
    state.bodies = [];
    const { store } = await mount(state, '#/practise/QE1');
    await waitFor(async () => expect(await store.get('keys')).toBeTruthy());
    state.online = false;
    await start(user);
    const size = sessionSize();
    for (let i = 0; i < size; i += 1) {
      await answerCurrent(user, store, false);
      await user.click(
        screen.getByRole('button', { name: i === size - 1 ? 'See results' : 'Next question' }),
      );
    }
    await screen.findByRole('heading', { name: /Session complete/ });
    expect(screen.getByText(new RegExp(`${size} answers? waiting to sync`))).toBeInTheDocument();
    expect(state.ingested).toHaveLength(0);
    expect(await store.unsynced(50)).toHaveLength(size);
    state.online = true;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => expect(state.ingested).toHaveLength(size));
    // A second delivery of the same records is a duplicate, and nothing is added.
    await waitFor(async () => expect(await store.unsynced(50)).toHaveLength(0));
    expect((await store.allEvidence()).length).toBe(size);
    expect(new Set(state.ingested).size).toBe(size);
    await waitFor(() =>
      expect(screen.getByText(/Every answer has been checked by the server/)).toBeInTheDocument(),
    );
  });
});
