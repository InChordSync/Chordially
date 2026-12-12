import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { evaluateLocal } from '@chordially/mastery-engine';
import { describe, expect, it } from 'vitest';
import { PackUnit } from '@chordially/contracts';
import { LEARNER_KEY, emptyLearner } from '../src/lib/learner';
import type { ExamSession, LearnerState, PracticeSession } from '../src/lib/learner';
import { LocalStore, openAppDb } from '../src/lib/db';
import { needsWork, recentActivity, suggest } from '../src/lib/recommend';
import { objectiveViews } from '../src/lib/view';
import type { ObjectiveView } from '../src/lib/view';
import { currentPracticeItem, answerOnScreen, mount, newState } from './helpers';
import type { NetState } from './helpers';
import { file } from './fake-network';

type User = ReturnType<typeof userEvent.setup>;
const unit = PackUnit.parse(file('unit'));
const manifest = file('manifest');

const prog = (objectiveId: string, state: string, extra: Record<string, unknown> = {}) => ({
  objectiveId,
  state,
  reason: `Reason for ${objectiveId} (${state}).`,
  reasonCode: state,
  qualifyingAttempts: state === 'not_started' ? 0 : 6,
  correctInWindow: state === 'mastered' || state === 'secure' ? 5 : 2,
  windowSize: 6,
  provisionalUpgrade: false,
  persistentMisconceptions: [],
  ...extra,
});
const fresh = async (name: string) => new LocalStore(await openAppDb(name));
const seed = (store: LocalStore, learner: Partial<LearnerState>) =>
  store.set(LEARNER_KEY, { ...emptyLearner(), ...learner });

async function practiseOnce(user: User, store: LocalStore, correct: boolean, n = 1) {
  await user.click(await screen.findByRole('button', { name: 'Start session' }));
  for (let i = 0; i < n; i += 1) {
    const id = await currentPracticeItem(store);
    await answerOnScreen(user, id, correct);
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    await screen.findByRole('status');
    if (i < n - 1) await user.click(screen.getByRole('button', { name: 'Next question' }));
  }
}

describe('L7 Dashboard: a new learner', () => {
  it('explains that nothing is counted yet, suggests the first lesson, and shows no percentages', async () => {
    await mount(newState(), '#/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Your learning' }),
    ).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: 'Start here' });
    expect(
      within(panel).getByRole('heading', { name: /Learn: What is a quadratic equation\?/ }),
    ).toBeInTheDocument();
    expect(within(panel).getByText('You have not started this one yet.')).toBeInTheDocument();
    const overall = screen.getByRole('heading', { name: 'Overall progress' }).closest('section')!;
    expect(within(overall).getByText(/0 of 7/)).toBeInTheDocument();
    expect(within(overall).getByText(/Nothing counted yet/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d\s?%/);
    expect(screen.getByText(/guest/)).toBeInTheDocument();
    expect(
      screen.getByText('Nothing yet. Your lessons, practice and papers will appear here.'),
    ).toBeInTheDocument();
  });
});

describe('L7 Dashboard: verified progress from the server', () => {
  const progress = [
    prog('QE1', 'secure'),
    prog('QE2', 'mastered'),
    prog('QE3', 'practising'),
    prog('QE4', 'needs_review'),
    prog('QE5', 'learning', { persistentMisconceptions: [unit.misconceptions[0]!.id] }),
  ];
  const withProgress = () => ({ ...newState(), progress }) as NetState;

  it('shows the server state, counts, review needs and recommendations, and says the progress is confirmed', async () => {
    await mount(withProgress(), '#/');
    await screen.findByRole('heading', { level: 1, name: 'Your learning' });
    const overall = screen.getByRole('heading', { name: 'Overall progress' }).closest('section')!;
    await waitFor(() => expect(within(overall).getByText(/2 of 7/)).toBeInTheDocument());
    expect(within(overall).getByText(/Confirmed by the server/)).toBeInTheDocument();
    const attention = screen
      .getByRole('heading', { name: 'Areas needing improvement' })
      .closest('section')!;
    expect(within(attention).getByText('QE4', { selector: '.code' })).toBeInTheDocument();
    expect(within(attention).getByText(/Reason for QE4/)).toBeInTheDocument();
    expect(within(attention).getByText(/Repeated slip/)).toBeInTheDocument();
    const recs = screen.getByRole('heading', { name: 'Recommended for you' }).closest('section')!;
    expect(within(recs).getAllByRole('link')[0]).toHaveTextContent('Review: ');
    expect(
      screen.getByLabelText('2 mastered, 2 building, 1 need review, 2 not started'),
    ).toBeInTheDocument();
  });

  it('shows the same state for an objective on the dashboard, the unit page, Practise and Progress', async () => {
    const state = withProgress();
    await mount(state, '#/learn/u/mathematics.quadratic-equations');
    await screen.findByRole('heading', { level: 1, name: 'Quadratic Equations' });
    const rowOf = (code: string) =>
      screen
        .getAllByText(code, { selector: '.code' })
        .map((el) => el.closest('.unit-lesson, .tbl-row, .obj-line'))
        .find(Boolean) as HTMLElement;
    await waitFor(() => expect(within(rowOf('QE4')).getByText('Needs review')).toBeInTheDocument());
    expect(within(rowOf('QE2')).getByText('Mastered')).toBeInTheDocument();
    for (const [hash, heading] of [
      ['#/progress', 'Progress'],
      ['#/practise', 'Practise'],
      ['#/', 'Your learning'],
    ] as const) {
      window.location.hash = hash;
      await screen.findByRole('heading', { level: 1, name: heading });
      expect(within(rowOf('QE4')).getByText('Needs review')).toBeInTheDocument();
      expect(within(rowOf('QE1')).getByText('Secure')).toBeInTheDocument();
      expect(within(rowOf('QE6')).getByText('Not started')).toBeInTheDocument();
    }
  });

  it('says there is not enough evidence to judge, and does not for objectives that have enough', async () => {
    await mount(withProgress(), '#/progress');
    await screen.findByRole('heading', { level: 1, name: 'Progress' });
    await waitFor(() => expect(screen.getAllByText(/Reason for QE1/).length).toBeGreaterThan(0));
    const qe6 = screen.getByText('QE6', { selector: '.code' }).closest('.tbl-row') as HTMLElement;
    expect(within(qe6).getByText(/Not enough answers yet to say/)).toBeInTheDocument();
    const qe5 = screen.getByText('QE5', { selector: '.code' }).closest('.tbl-row') as HTMLElement;
    expect(within(qe5).getByText(/Not enough answers yet to say/)).toBeInTheDocument();
    const qe2 = screen.getByText('QE2', { selector: '.code' }).closest('.tbl-row') as HTMLElement;
    expect(within(qe2).queryByText(/Not enough answers yet/)).not.toBeInTheDocument();
    expect(
      within(qe2).getByText(/5 of your last 6 counted answers were correct/),
    ).toBeInTheDocument();
    expect(within(qe2).queryByText(/Calculated on this device/)).not.toBeInTheDocument();
  });
});

describe('L7 Dashboard: unverified evidence is never shown as verified mastery', () => {
  it('marks progress calculated on the device as provisional, and the answers as waiting to sync', async () => {
    const user = userEvent.setup();
    const state = newState();
    const { store } = await mount(state, '#/');
    await waitFor(async () => expect(await store.get('keys')).toBeTruthy());
    state.online = false;
    window.location.hash = '#/practise/QE2';
    await practiseOnce(user, store, true, 2);
    window.location.hash = '#/';
    await screen.findByRole('heading', { level: 1, name: 'Your learning' });
    expect(screen.getByText(/2 answers waiting to sync/)).toBeInTheDocument();
    expect(screen.getByText(/not yet counted towards your progress/)).toBeInTheDocument();
    expect(screen.getByText(/Calculated on this device from your answers/)).toBeInTheDocument();
    expect(screen.queryByText(/Confirmed by the server/)).not.toBeInTheDocument();
    window.location.hash = '#/progress';
    await screen.findByRole('heading', { level: 1, name: 'Progress' });
    const qe2 = screen.getByText('QE2', { selector: '.code' }).closest('.tbl-row') as HTMLElement;
    expect(within(qe2)).toBeTruthy();
    expect(within(qe2).getByText(/Calculated on this device/)).toBeInTheDocument();
    expect(within(qe2).getByText(/0 verified · 2 waiting to sync/)).toBeInTheDocument();
  });

  it('separates verified answers from those the server saved but does not count', async () => {
    const user = userEvent.setup();
    const state = newState();
    state.verdict = (r) => ({
      serverCorrect: true,
      trust: r['assisted'] ? 'X' : 'P',
      eligibility: r['assisted'] ? 'excluded' : 'eligible',
    });
    const { store } = await mount(state, '#/practise/QE2');
    await user.click(await screen.findByRole('button', { name: 'Start session' }));
    // One answer with a hint (the server will not count it), one without.
    await user.click(screen.getByRole('button', { name: 'Show a hint' }));
    for (let i = 0; i < 2; i += 1) {
      const id = await currentPracticeItem(store);
      await answerOnScreen(user, id, true);
      await user.click(screen.getByRole('button', { name: 'Check answer' }));
      await screen.findByRole('status');
      if (i === 0) await user.click(screen.getByRole('button', { name: 'Next question' }));
    }
    await waitFor(() => expect(state.ingested).toHaveLength(2));
    window.location.hash = '#/progress';
    await screen.findByRole('heading', { level: 1, name: 'Progress' });
    const qe2 = screen.getByText('QE2', { selector: '.code' }).closest('.tbl-row') as HTMLElement;
    await waitFor(() =>
      expect(
        within(qe2).getByText(/1 verified · 0 waiting to sync · 1 saved, not counted/),
      ).toBeInTheDocument(),
    );
  });

  it('keeps lesson checkpoint answers out of mastery', async () => {
    const user = userEvent.setup();
    const state = newState();
    const { store } = await mount(state, '#/learn/QE1');
    await screen.findByRole('heading', { level: 1 });
    await user.click(
      within(screen.getByRole('navigation', { name: 'Lesson steps' })).getByRole('link', {
        name: 'Check your understanding',
      }),
    );
    const form = screen.getByRole('form', { name: 'Check 1' });
    await answerOnScreen(user, unit.lessons[0]!.checkItemIds[0]!, true, form);
    await user.click(within(form).getByRole('button', { name: 'Check' }));
    await within(form).findByText('Correct');
    expect((await store.allEvidence())[0]).toMatchObject({ mode: 'learn' });
    window.location.hash = '#/progress';
    await screen.findByRole('heading', { level: 1, name: 'Progress' });
    const qe1 = screen.getByText('QE1', { selector: '.code' }).closest('.tbl-row') as HTMLElement;
    expect(within(qe1).getByText('Not started')).toBeInTheDocument();
  });

  it('shows progress after reconnecting and syncing, and clears the waiting notice', async () => {
    const user = userEvent.setup();
    const state = newState();
    const { store } = await mount(state, '#/');
    await waitFor(async () => expect(await store.get('keys')).toBeTruthy());
    state.online = false;
    window.location.hash = '#/practise/QE2';
    await practiseOnce(user, store, true, 1);
    window.location.hash = '#/';
    expect(await screen.findByText(/1 answer waiting to sync/)).toBeInTheDocument();
    state.online = true;
    state.progress = [prog('QE2', 'practising')];
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(screen.queryByText(/waiting to sync/)).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByText(/Confirmed by the server/)).toBeInTheDocument());
  });
});

describe('L7 Dashboard: resume, activity and history', () => {
  const session = (over: Partial<PracticeSession>): PracticeSession => ({
    id: crypto.randomUUID(),
    objectiveIds: ['QE2'],
    size: 5,
    startedAt: Date.now() - 4_000_000,
    finishedAt: Date.now() - 3_900_000,
    answers: [],
    packVersion: manifest.packVersion,
    contentHash: manifest.contentHash,
    ...over,
  });
  const exam = (over: Partial<ExamSession>): ExamSession => ({
    id: crypto.randomUUID(),
    setId: 's',
    title: 'Quadratic Equations: mock',
    itemIds: unit.examSets[0]!.itemIds,
    durationMs: 1_200_000,
    startedAt: Date.now() - 7_000_000,
    index: 0,
    answers: {},
    flags: [],
    touched: {},
    evidenceIds: {},
    status: 'submitted',
    submittedAt: Date.now() - 6_000_000,
    packVersion: manifest.packVersion,
    contentHash: manifest.contentHash,
    ...over,
  });

  it('lists recent activity newest first, recent practice and the exam history', async () => {
    const store = await fresh('hist');
    await seed(store, {
      lessons: {
        QE1: {
          stepsDone: [],
          step: 0,
          checkpoints: {},
          completedAt: Date.now() - 9_000_000,
          updatedAt: Date.now() - 9_000_000,
        },
      },
      practice: [session({})],
      exams: [exam({})],
    });
    await mount(newState(), '#/', store);
    await screen.findByRole('heading', { level: 1, name: 'Your learning' });
    const feed = screen.getByRole('heading', { name: 'Recent activity' }).closest('section')!;
    const texts = within(feed)
      .getAllByRole('link')
      .map((a) => a.textContent ?? '');
    expect(texts[0]).toMatch(/Practised QE2/);
    expect(texts[1]).toMatch(/Submitted Quadratic Equations: mock/);
    expect(texts[2]).toMatch(/Finished the lesson/);
    expect(
      within(
        screen.getByRole('heading', { name: 'Recent practice' }).closest('section')!,
      ).getByText(/QE2: 0 of 0 correct/),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('heading', { name: 'Exam history' }).closest('section')!).getByText(
        /Quadratic Equations: mock: 0 of 8/,
      ),
    ).toBeInTheDocument();
  });

  it('puts an exam in progress first, then practice in progress, then a lesson in progress', async () => {
    const lessonState = {
      QE3: { stepsDone: ['a'], step: 2, checkpoints: {}, updatedAt: Date.now() },
    };
    const a = await fresh('r1');
    await seed(a, {
      lessons: lessonState,
      lastLesson: 'QE3',
      practice: [session({ finishedAt: undefined, currentItemId: 'x' } as never)],
      exams: [exam({ status: 'active', submittedAt: undefined, startedAt: Date.now() - 60_000 })],
    });
    const first = await mount(newState(), '#/', a);
    expect(await screen.findByRole('region', { name: 'Resume your exam' })).toBeInTheDocument();
    first.unmount();
    const b = await fresh('r2');
    await seed(b, {
      lessons: lessonState,
      lastLesson: 'QE3',
      practice: [session({ finishedAt: undefined, currentItemId: 'x' } as never)],
    });
    const second = await mount(newState(), '#/', b);
    expect(await screen.findByRole('region', { name: 'Resume practice' })).toBeInTheDocument();
    second.unmount();
    const c = await fresh('r3');
    await seed(c, { lessons: lessonState, lastLesson: 'QE3' });
    await mount(newState(), '#/', c);
    const card = await screen.findByRole('region', { name: 'Continue learning' });
    expect(within(card).getByRole('link', { name: /Continue lesson/ })).toHaveAttribute(
      'href',
      '#/learn/QE3',
    );
  });
});

describe('L7 mastery model and recommendations', () => {
  const view = (
    id: string,
    state: ObjectiveView['state'],
    over: Partial<ObjectiveView> = {},
  ): ObjectiveView => ({
    objectiveId: id,
    state,
    reason: `r-${id}`,
    source: 'verified',
    qualifyingAttempts: 6,
    windowSize: 6,
    correctInWindow: 3,
    insufficient: state === 'not_started' || state === 'learning',
    pendingAnswers: 0,
    persistentMisconceptions: [],
    provisionalUpgrade: false,
    ...over,
  });
  const views = (
    states: Record<string, ObjectiveView['state']>,
    over: Record<string, Partial<ObjectiveView>> = {},
  ) =>
    new Map(
      unit.objectives.map((o) => [o.id, view(o.id, states[o.id] ?? 'not_started', over[o.id])]),
    );

  it('asks for a review first, then a repeated slip, then a lesson, then practice, and only then a paper', () => {
    const slip = unit.misconceptions[0]!.id;
    const out = suggest(
      unit,
      views(
        { QE1: 'practising', QE2: 'needs_review', QE3: 'learning', QE4: 'practising' },
        { QE4: { persistentMisconceptions: [slip] } },
      ),
      emptyLearner(),
      10,
    );
    expect(out.map((s) => s.id)).toEqual([
      'review:QE2',
      'slip:QE4',
      'learn:QE3',
      'learn:QE5',
      'learn:QE6',
      'learn:QE7',
      'practise:QE1',
      'practise:QE4',
    ]);
    expect(out[0]).toMatchObject({ kind: 'review', href: '#/practise/QE2' });
  });

  it('suggests practice rather than the lesson once the lesson is finished, and a paper when everything is mastered', () => {
    const done = {
      ...emptyLearner(),
      lessons: { QE3: { stepsDone: [], step: 0, checkpoints: {}, completedAt: 1, updatedAt: 1 } },
    };
    const out = suggest(unit, views({ QE3: 'learning' }), done, 20);
    expect(out.find((s) => s.objectiveId === 'QE3')).toMatchObject({ id: 'practise:QE3' });
    const all = Object.fromEntries(unit.objectives.map((o) => [o.id, 'mastered' as const]));
    expect(suggest(unit, views(all), emptyLearner())).toEqual([
      expect.objectContaining({ id: 'exam', kind: 'exam' }),
    ]);
  });

  it('limits and de-duplicates suggestions, and finds the objectives that need work', () => {
    expect(suggest(unit, views({}), emptyLearner())).toHaveLength(3);
    const slip = unit.misconceptions[0]!.id;
    const v = views(
      { QE1: 'needs_review', QE2: 'practising' },
      { QE2: { persistentMisconceptions: [slip] } },
    );
    expect(needsWork(unit, v).map((n) => [n.objectiveId, n.lapsed])).toEqual([
      ['QE1', true],
      ['QE2', false],
    ]);
  });

  it('summarises recent activity from what is kept on the device, newest first', () => {
    const out = recentActivity(unit, {
      ...emptyLearner(),
      lessons: {
        QE1: { stepsDone: [], step: 0, checkpoints: {}, updatedAt: 50 },
        QE2: { stepsDone: [], step: 0, checkpoints: {}, completedAt: 90, updatedAt: 90 },
      },
    });
    expect(out.map((a) => a.at)).toEqual([90, 50]);
    expect(out[0]!.text).toMatch(/^Finished the lesson/);
    expect(out[1]!.text).toMatch(/^Worked on the lesson/);
  });

  it('takes its states from the mastery engine and from the server, and never calculates mastery itself', async () => {
    const store = await fresh('engine');
    const { loadPack } = await import('../src/lib/pack');
    const { makeFetch } = await import('./fake-network');
    const { localProgress } = await import('../src/lib/progress');
    const pack = await loadPack(store, makeFetch(newState()));
    const mains = [...pack.items.values()].filter(
      (i) => i.objectiveId === 'QE2' && i.bank === 'main',
    );
    const evidence = mains.map((i, n) => ({
      evidenceId: `e${n}`,
      deviceId: 'd',
      deviceSeq: n,
      itemId: i.id,
      packVersion: 'v',
      mode: 'practise' as const,
      response: 'x',
      presentedAt: new Date(1000 + n).toISOString(),
      answeredAt: new Date(2000 + n * 10).toISOString(),
      activeMs: 1000,
      assisted: false,
      guessed: false,
      clientMark: true,
      correct: n % 2 === 0,
      misconceptionId: null,
      synced: 0 as const,
    }));
    const local = localProgress(pack, evidence);
    const views = objectiveViews(pack, undefined, local, evidence);
    // The view is exactly what the engine says for the same evidence.
    const direct = evaluateLocal(
      evidence.map((e) => ({
        evidenceId: e.evidenceId,
        itemId: e.itemId,
        correct: e.correct,
        assisted: false,
        guessed: false,
        difficulty: pack.items.get(e.itemId)!.difficulty,
        misconceptionId: null,
        targetsMisconceptions: [],
        claimedAtMs: new Date(e.answeredAt).getTime(),
        deviceId: 'd',
        deviceSeq: e.deviceSeq,
      })),
      {
        id: 'QE2',
        highestDifficulty: pack.unit.objectives.find((o) => o.id === 'QE2')!.highestDifficulty,
      },
      Date.now(),
    );
    expect(views.get('QE2')).toMatchObject({
      state: direct.state,
      reason: direct.reason,
      source: 'device',
      pendingAnswers: mains.length,
    });
    // When the server has spoken, its evaluation replaces the device's.
    const server = {
      asOf: new Date().toISOString(),
      paramsVersion: 'p',
      counts: {},
      objectives: [prog('QE2', 'mastered')],
    } as never;
    expect(objectiveViews(pack, server, local, evidence).get('QE2')).toMatchObject({
      state: 'mastered',
      source: 'verified',
    });
  });
});
