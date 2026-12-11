import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { buildCustomPaper } from '../src/lib/exam';
import { LEARNER_KEY } from '../src/lib/learner';
import type { ExamSession, LearnerState } from '../src/lib/learner';
import { loadPack } from '../src/lib/pack';
import { LocalStore, openAppDb } from '../src/lib/db';
import { activeExamOf, answerOnScreen, keyOf, mount, newState } from './helpers';
import { file, makeFetch } from './fake-network';

type User = ReturnType<typeof userEvent.setup>;
const unit = file('unit');
const paper: string[] = unit.examSets[0].itemIds;
const startMock = async (user: User) =>
  user.click(await screen.findByRole('button', { name: 'Start mock paper' }));
const palette = () => screen.getAllByRole('group', { name: 'Question palette' })[0]!;
const cell = (n: number) =>
  within(palette()).getByRole('button', { name: new RegExp(`^Question ${n}:`) });
const submit = async (user: User) => {
  await user.click(screen.getAllByRole('button', { name: 'Submit exam' })[0]!);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit exam' }));
};

describe('L6 Exam prep: setup', () => {
  it('is available straight away, with a mock paper and a custom paper, and needs no lesson or practice', async () => {
    await mount(newState(), '#/exam');
    expect(await screen.findByRole('heading', { level: 1, name: 'Exam prep' })).toBeInTheDocument();
    expect(screen.getByText(unit.examSets[0].title)).toBeInTheDocument();
    expect(
      screen.getByText(
        new RegExp(
          `${paper.length} questions across 7 objectives · ${unit.examSets[0].durationMinutes} minutes`,
        ),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/not official examination papers/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start mock paper' })).toBeEnabled();
  });

  it('builds a custom paper from chosen objectives, with its length and time shown', async () => {
    const user = userEvent.setup();
    await mount(newState(), '#/exam');
    const start = await screen.findByRole('button', { name: 'Start custom paper' });
    expect(start).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'QE2' }));
    await user.click(screen.getByRole('button', { name: 'QE3' }));
    await user.click(screen.getByRole('button', { name: '5' }));
    expect(screen.getByText('5 questions, 13 minutes.')).toBeInTheDocument();
    expect(start).toBeEnabled();
  });

  it('builds the same custom paper from the same seed, balanced across objectives, from the main bank', async () => {
    const store = new LocalStore(await openAppDb('paper'));
    const pack = await loadPack(store, makeFetch(newState()));
    const a = buildCustomPaper(pack, ['QE2', 'QE3'], 6, 'seed-1');
    expect(buildCustomPaper(pack, ['QE2', 'QE3'], 6, 'seed-1')).toEqual(a);
    expect(buildCustomPaper(pack, ['QE2', 'QE3'], 6, 'seed-2')).not.toEqual(a);
    const objectives = a.map((id) => pack.items.get(id)!.objectiveId);
    expect(objectives.filter((o) => o === 'QE2')).toHaveLength(3);
    expect(objectives.filter((o) => o === 'QE3')).toHaveLength(3);
    expect(a.every((id) => pack.items.get(id)!.bank === 'main')).toBe(true);
    expect(new Set(a).size).toBe(6);
    // A request larger than the bank is capped at the objective's main-bank size.
    const qe1Main = [...pack.items.values()].filter(
      (i) => i.objectiveId === 'QE1' && i.bank === 'main',
    ).length;
    expect(buildCustomPaper(pack, ['QE1'], 99, 's')).toHaveLength(qe1Main);
  });
});

describe('L6 Exam prep: the sitting', () => {
  it('shows no feedback, no correct answer and no solution while the exam is active', async () => {
    const user = userEvent.setup();
    await mount(newState(), '#/exam');
    await startMock(user);
    await screen.findByRole('timer');
    expect(document.querySelector('.opt.right, .opt.wrong, .feedback')).toBeNull();
    expect(screen.queryByText(/Correct answer|Worked solution|Not quite/)).not.toBeInTheDocument();
    const html = document.body.innerHTML;
    for (const id of paper) {
      const k = keyOf(id);
      if (k.solutionHtml) expect(html).not.toContain(k.solutionHtml.slice(0, 80));
    }
    // Answering does not change that: no feedback appears while the exam is active.
    await answerOnScreen(user, paper[0] as string, true);
    expect(document.querySelector('.opt.right, .opt.wrong, .feedback')).toBeNull();
    expect(screen.queryByText(/Correct\b|Not quite/)).not.toBeInTheDocument();
  });

  it('keeps answers and flags while moving between questions, and shows each question as answered, flagged or open', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/exam');
    await startMock(user);
    await screen.findByRole('timer');
    const first = (await activeExamOf(store)).itemIds[0] as string;
    await answerOnScreen(user, first, true);
    await user.click(screen.getByRole('button', { name: 'Flag for review' }));
    expect(screen.getByRole('button', { name: 'Flagged for review' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(cell(1)).toHaveAccessibleName('Question 1: answered, flagged for review');
    expect(cell(2)).toHaveAccessibleName('Question 2: not answered');

    await user.click(screen.getByRole('button', { name: /Next/ }));
    expect(
      await screen.findByText(/Question 2 of/, { selector: '.q-meta span' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Flag for review' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await user.click(screen.getByRole('button', { name: /Previous/ }));
    // The first answer is still there.
    const radios = document.querySelectorAll('input[type="radio"]');
    const chosen = [...radios].find((r) => (r as HTMLInputElement).checked) as
      HTMLInputElement | undefined;
    const numeric = document.querySelector('input[type="text"]') as HTMLInputElement | null;
    expect(chosen?.value ?? numeric?.value).toBeTruthy();
    await user.click(cell(5));
    expect(screen.getByText(/Question 5 of/, { selector: '.q-meta span' })).toBeInTheDocument();
    expect(cell(5)).toHaveAttribute('aria-current', 'true');
    const counts = document.querySelector('.palette-col .counts') as HTMLElement;
    expect(counts).toHaveTextContent(/1\s*answered/);
    expect(counts).toHaveTextContent(/1\s*flagged/);
  });

  it('recovers the same paper, position, answers and flags after a refresh, and the clock keeps its start', async () => {
    const user = userEvent.setup();
    const state = newState();
    const first = await mount(state, '#/exam');
    await startMock(user);
    await screen.findByRole('timer');
    const before = await activeExamOf(first.store);
    await answerOnScreen(user, before.itemIds[0] as string, false);
    await user.click(screen.getByRole('button', { name: 'Flag for review' }));
    await user.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(async () => expect((await activeExamOf(first.store)).index).toBe(1));
    first.unmount();

    await mount(state, '#/exam', first.store);
    await screen.findByRole('timer');
    expect(
      await screen.findByText(/Question 2 of/, { selector: '.q-meta span' }),
    ).toBeInTheDocument();
    const after = await activeExamOf(first.store);
    expect(after.itemIds).toEqual(before.itemIds);
    expect(after.startedAt).toBe(before.startedAt);
    expect(after.flags).toEqual([before.itemIds[0]]);
    expect(Object.keys(after.answers)).toEqual([before.itemIds[0]]);
    expect(cell(1)).toHaveAccessibleName('Question 1: answered, flagged for review');
  });

  it('asks before the page is closed or refreshed during the exam', async () => {
    const user = userEvent.setup();
    await mount(newState(), '#/exam');
    await startMock(user);
    await screen.findByRole('timer');
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('keeps the exam running when the learner leaves, and resumes it from Exam prep', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/exam');
    await startMock(user);
    await screen.findByRole('timer');
    const started = (await activeExamOf(store)).startedAt;
    await user.click(screen.getByRole('link', { name: /Leave/ }));
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    window.location.hash = '#/exam';
    await screen.findByRole('timer');
    expect((await activeExamOf(store)).startedAt).toBe(started);
  });

  it('turns the timer amber, then red, as time runs low', async () => {
    const state = newState();
    const store = new LocalStore(await openAppDb('timer'));
    await seedExam(store, { startedAt: Date.now() - (20 * 60_000 - 4 * 60_000) });
    const view = await mount(state, '#/exam', store);
    expect((await screen.findByRole('timer')).className).toContain('warn');
    view.unmount();
    const store2 = new LocalStore(await openAppDb('timer2'));
    await seedExam(store2, { startedAt: Date.now() - (20 * 60_000 - 30_000) });
    await mount(state, '#/exam', store2);
    expect((await screen.findByRole('timer')).className).toContain('crit');
  });
});

describe('L6 Exam prep: submission and results', () => {
  it('confirms before submitting, with a summary, and lets the learner return to the paper', async () => {
    const user = userEvent.setup();
    const { store } = await mount(newState(), '#/exam');
    await startMock(user);
    await screen.findByRole('timer');
    await answerOnScreen(user, (await activeExamOf(store)).itemIds[0] as string, true);
    await user.click(screen.getAllByRole('button', { name: 'Submit exam' })[0]!);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(
      `You have answered 1 question. ${paper.length - 1} are not answered.`,
    );
    await user.click(within(dialog).getByRole('button', { name: 'Return to the exam' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('timer')).toBeInTheDocument();
    expect((await activeExamOf(store)).status).toBe('active');
  });

  it('submits once: marks stay with the server, evidence is exam-mode and tied to the release, and results show the review', async () => {
    const user = userEvent.setup();
    const state = newState();
    state.bodies = [];
    const { store } = await mount(state, '#/exam');
    await startMock(user);
    await screen.findByRole('timer');
    const exam = await activeExamOf(store);
    // Answer the first three: right, wrong, right.
    for (const [i, ok] of [true, false, true].entries()) {
      await answerOnScreen(user, exam.itemIds[i] as string, ok);
      await user.click(screen.getByRole('button', { name: /Next/ }));
    }
    await submit(user);
    expect(await screen.findByLabelText(`2 of ${paper.length} correct`)).toBeInTheDocument();
    await waitFor(() => expect(state.bodies).toHaveLength(3));
    for (const r of state.bodies!) {
      expect(r).toMatchObject({
        mode: 'exam',
        assisted: false,
        guessed: false,
        packVersion: file('manifest').packVersion,
      });
      for (const f of ['correct', 'misconceptionId', 'score']) expect(r).not.toHaveProperty(f);
    }
    expect(state.bodies!.map((r) => r.evidenceId)).toEqual(
      exam.itemIds.slice(0, 3).map((id) => exam.evidenceIds[id]),
    );
    // The review shows the answer and worked solution now, and says which questions were left.
    const q2 = screen.getByRole('article', { name: 'Question 2' });
    expect(within(q2).getByText('Not correct')).toBeInTheDocument();
    expect(within(q2).getByText('Correct answer')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Question 5' })).toHaveTextContent('Not answered');
    expect(screen.getByRole('list', { name: 'Questions at a glance' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'By objective' })).toBeInTheDocument();
    expect((await store.allEvidence()).filter((e) => e.mode === 'exam')).toHaveLength(3);
  });

  it('adds no duplicate evidence when a submission is retried after an interruption', async () => {
    const user = userEvent.setup();
    const state = newState();
    const store = new LocalStore(await openAppDb('retry'));
    const exam = await seedExam(store, { answered: 3 });
    // The first attempt got as far as saving one answer's evidence, then the tab died.
    const pack = await loadPack(store, makeFetch(state));
    const id0 = exam.itemIds[0] as string;
    await store.addEvidence({
      evidenceId: exam.evidenceIds[id0] as string,
      deviceId: crypto.randomUUID(),
      deviceSeq: 0,
      itemId: id0,
      packVersion: pack.manifest.packVersion,
      mode: 'exam',
      response: exam.answers[id0] as string,
      assisted: false,
      guessed: false,
      presentedAt: new Date(exam.startedAt).toISOString(),
      answeredAt: new Date().toISOString(),
      activeMs: 1000,
      clientMark: null,
      correct: true,
      misconceptionId: null,
      synced: 0,
    } as never);
    await mount(state, '#/exam', store);
    await screen.findByRole('timer');
    await submit(user);
    await screen.findByLabelText(new RegExp(`of ${paper.length} correct`));
    const ev = (await store.allEvidence()).filter((e) => e.mode === 'exam');
    expect(ev).toHaveLength(3);
    expect(new Set(ev.map((e) => e.evidenceId)).size).toBe(3);
  });

  it('submits for the learner when time has run out, even if the app was closed, and says so', async () => {
    const state = newState();
    const store = new LocalStore(await openAppDb('expired'));
    const exam = await seedExam(store, { answered: 2, startedAt: Date.now() - 3 * 60 * 60_000 });
    await mount(state, '#/exam', store);
    expect(await screen.findByRole('heading', { level: 1, name: exam.title })).toBeInTheDocument();
    expect(
      screen.getByText(/Time was up, so your answers were submitted for you/),
    ).toBeInTheDocument();
    const saved = (await store.get<LearnerState>(LEARNER_KEY))!.exams[0]!;
    expect(saved).toMatchObject({ status: 'submitted', endedBy: 'time' });
    expect((await store.allEvidence()).filter((e) => e.mode === 'exam')).toHaveLength(2);
  });

  it("shows the server's marking over the device's, and says when answers are waiting to sync", async () => {
    const user = userEvent.setup();
    const state = newState();
    state.verdict = () => ({ serverCorrect: false, trust: 'P', eligibility: 'eligible' });
    const { store } = await mount(state, '#/exam');
    await startMock(user);
    await screen.findByRole('timer');
    const exam = await activeExamOf(store);
    await answerOnScreen(user, exam.itemIds[0] as string, true);
    await submit(user);
    // The server's verdict arrives only after the submitted answer has synced and the results have re-rendered: real
    // work that can take longer than the default one second on a busy CI runner.
    await waitFor(
      () => expect(screen.getByLabelText(`0 of ${paper.length} correct`)).toBeInTheDocument(),
      { timeout: 5000 },
    );
    expect(
      within(screen.getByRole('article', { name: 'Question 1' })).getByText('Not correct'),
    ).toBeInTheDocument();
  });

  it('queues exam evidence offline and shows it as waiting', async () => {
    const user = userEvent.setup();
    const state = newState();
    const { store } = await mount(state, '#/exam');
    await waitFor(async () => expect(await store.get('keys')).toBeTruthy());
    state.online = false;
    await startMock(user);
    await screen.findByRole('timer');
    await answerOnScreen(user, (await activeExamOf(store)).itemIds[0] as string, true);
    await submit(user);
    expect(await screen.findByText(/1 answer waiting to sync/)).toBeInTheDocument();
    expect(await store.unsynced(10)).toHaveLength(1);
    state.online = true;
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(state.ingested).toHaveLength(1));
  });

  it('shows a not-found state for a result that does not exist', async () => {
    await mount(newState(), '#/exam/results/nope');
    expect(
      await screen.findByRole('heading', { name: /That exam could not be found/ }),
    ).toBeInTheDocument();
  });
});

/** Puts an exam in progress on the device, as if the learner had started it earlier. */
async function seedExam(
  store: LocalStore,
  over: { startedAt?: number; answered?: number } = {},
): Promise<ExamSession> {
  const set = unit.examSets[0];
  const itemIds: string[] = set.itemIds;
  const answers: Record<string, string> = {};
  for (const id of itemIds.slice(0, over.answered ?? 0)) {
    const k = keyOf(id);
    answers[id] =
      k.responseType === 'multiple_choice' ? k.correctChoiceId : String(k.accepted[0]!.value);
  }
  const exam: ExamSession = {
    id: crypto.randomUUID(),
    setId: set.id,
    title: set.title,
    itemIds,
    durationMs: set.durationMinutes * 60_000,
    startedAt: over.startedAt ?? Date.now() - 60_000,
    index: 0,
    answers,
    flags: [],
    touched: Object.fromEntries(
      Object.keys(answers).map((id) => [
        id,
        { first: Date.now() - 50_000, last: Date.now() - 40_000 },
      ]),
    ),
    evidenceIds: Object.fromEntries(itemIds.map((id) => [id, crypto.randomUUID()])),
    status: 'active',
    packVersion: file('manifest').packVersion,
    contentHash: file('manifest').contentHash,
  };
  await store.set(LEARNER_KEY, { lessons: {}, practice: [], exams: [exam] } satisfies LearnerState);
  return exam;
}
