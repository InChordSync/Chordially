import { createHash } from 'node:crypto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { LocalStore, openAppDb } from '../src/lib/db';
import type { LearnerState } from '../src/lib/learner';
import { configuredSubjects } from '../src/lib/subjects';
import { file, makeFetch, releaseManifest } from './fake-network';
import { newState } from './helpers';

/**
 * A second subject for these tests only: the built Quadratic Equations pack renamed and re-hashed, served the way the API
 * serves any unit. It is a test fixture; the product lists only what is published.
 */
const B = { subjectId: 'testing', unitId: 'testing.unit-b' };
const A = { subjectId: 'mathematics', unitId: 'mathematics.quadratic-equations' };
const RELEASE_B = '0195f3a0-7b1c-7000-8000-0000000000b2';
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
function packB(ref = B, subjectName = 'Biology') {
  const unit = JSON.stringify({
    ...file('unit'),
    id: ref.unitId,
    title: 'Cells and Tissues',
    subject: { id: ref.subjectId, name: subjectName },
  });
  const items = JSON.stringify(file('items'));
  const m = releaseManifest();
  const manifest = {
    ...m,
    packId: `${ref.unitId}.1`,
    unitId: ref.unitId,
    subjectId: ref.subjectId,
    files: [
      { path: 'items.json', sha256: sha(items), bytes: Buffer.byteLength(items) },
      { path: 'unit.json', sha256: sha(unit), bytes: Buffer.byteLength(unit) },
    ],
    release: { ...m.release, id: RELEASE_B },
  };
  return { unit, items, manifest };
}

function twoSubjectFetch(ref = B, subjectName = 'Biology') {
  const base = makeFetch(newState());
  const b = packB(ref, subjectName);
  const root = `/v1/content/${ref.subjectId}/${ref.unitId}`;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${root}/manifest`) return new Response(JSON.stringify(b.manifest));
    if (url === `${root}/releases/${RELEASE_B}/files/unit.json`) return new Response(b.unit);
    if (url === `${root}/releases/${RELEASE_B}/files/items.json`) return new Response(b.items);
    return base(input, init);
  }) as typeof fetch;
}

const done = (ids: string[]): LearnerState => ({
  lessons: Object.fromEntries(
    ids.map((id) => [
      id,
      { stepsDone: [], step: 0, checkpoints: {}, completedAt: 1, updatedAt: 1 },
    ]),
  ),
  lastLesson: ids[0],
  practice: [],
  exams: [],
});

async function mountTwo(hash: string, store?: LocalStore) {
  window.location.hash = hash;
  const s = store ?? new LocalStore(await openAppDb(`subjects-${Date.now()}-${Math.random()}`));
  render(<App deps={{ store: s, fetchFn: twoSubjectFetch(), subjects: [A, B] }} />);
  return s;
}

const switcher = () => document.querySelector<HTMLButtonElement>('.switcher.side .switcher-btn')!;

describe('Subjects: explore, switch, and progress kept per subject', () => {
  it('practise lists a subject once and switches between its units', async () => {
    const user = userEvent.setup();
    const C = { subjectId: 'mathematics', unitId: 'mathematics.unit-c' };
    window.location.hash = '#/practise';
    const store = new LocalStore(await openAppDb(`subjects-units-${Date.now()}`));
    render(<App deps={{ store, fetchFn: twoSubjectFetch(C, 'Mathematics'), subjects: [A, C] }} />);
    const subject = await screen.findByLabelText('Subject');
    expect(within(subject).getAllByRole('option')).toHaveLength(1);
    const unit = screen.getByLabelText('Unit') as HTMLSelectElement;
    await waitFor(() => expect(unit).toBeEnabled());
    expect(within(unit).getAllByRole('option')).toHaveLength(2);
    // The other unit can be chosen once its content has been read.
    await waitFor(() => expect(within(unit).getByRole('option', { name: /Cells/ })).toBeEnabled());
    await user.selectOptions(unit, C.unitId);
    await waitFor(async () => expect(await store.get('subject')).toBe(C.unitId), {
      timeout: 5000,
    });
  });

  it('lists each subject with its own progress, and opens the one chosen', async () => {
    const store = new LocalStore(await openAppDb(`subjects-seed-${Date.now()}`));
    await store.set('learner', done(['QE1']));
    await store.set(`learner:${B.unitId}`, done(['QE1', 'QE2']));
    await mountTwo('#/subjects', store);
    const list = await screen.findByRole('list', { name: 'Subjects' });
    await waitFor(() =>
      expect(within(list).getByText(/2 of 7 lessons finished/)).toBeInTheDocument(),
    );
    expect(within(list).getByText(/1 of 7 lessons finished/)).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: /Mathematics/ })).toBeInTheDocument();

    await userEvent.setup().click(within(list).getByRole('link', { name: /Biology/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Biology' })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getAllByText(/2 finished/).length).toBeGreaterThan(0);
  });

  it('switches from the switcher, keeps each subject separate and remembers the choice', async () => {
    const user = userEvent.setup();
    const store = new LocalStore(await openAppDb(`subjects-keep-${Date.now()}`));
    await store.set('learner', done(['QE1']));
    await store.set(`learner:${B.unitId}`, done(['QE1', 'QE2']));
    await mountTwo('#/learn', store);
    await screen.findByRole('heading', { level: 1, name: 'Mathematics' });
    expect(within(screen.getByRole('main')).getAllByText(/1 finished/).length).toBeGreaterThan(0);

    await user.click(switcher());
    expect(switcher()).toHaveAttribute('aria-expanded', 'true');
    await user.click(await screen.findByRole('menuitemradio', { name: /Biology/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Biology' })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getAllByText(/2 finished/).length).toBeGreaterThan(0);
    expect(await store.get('subject')).toBe(B.unitId);

    // Browsing a lesson in Biology writes to Biology's record only.
    window.location.hash = '#/learn/QE3';
    await screen.findByRole('heading', { level: 1 });
    await waitFor(async () =>
      expect((await store.get<LearnerState>(`learner:${B.unitId}`))!.lastLesson).toBe('QE3'),
    );
    expect((await store.get<LearnerState>('learner'))!.lastLesson).toBe('QE1');
    expect(Object.keys((await store.get<LearnerState>('learner'))!.lessons)).toEqual(['QE1']);

    // Back to Mathematics: its own record, untouched by anything done in Biology.
    window.location.hash = '#/learn';
    await screen.findByRole('heading', { level: 1, name: 'Biology' });
    await user.click(switcher());
    await user.click(await screen.findByRole('menuitemradio', { name: /Mathematics/ }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Mathematics' }),
    ).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getAllByText(/1 finished/).length).toBeGreaterThan(0);
    expect(await store.get('subject')).toBe(A.unitId);
  });

  it('opens on the subject the learner last chose', async () => {
    const store = new LocalStore(await openAppDb(`subjects-open-${Date.now()}`));
    await store.set('subject', B.subjectId);
    await store.set(`learner:${B.unitId}`, done(['QE1']));
    await mountTwo('#/', store);
    expect(await screen.findByText(/You are learning Biology/)).toBeInTheDocument();
  });

  it('opens a subject from its own address, and says so for one that does not exist', async () => {
    await mountTwo('#/subjects/testing');
    expect(await screen.findByRole('heading', { level: 1, name: 'Biology' })).toBeInTheDocument();
    window.location.hash = '#/subjects/nothing-here';
    expect(
      await screen.findByRole('heading', { name: /That subject could not be found/ }),
    ).toBeInTheDocument();
  });

  it('with one subject, lists only that subject and says more appear when published', async () => {
    window.location.hash = '#/subjects';
    const store = new LocalStore(await openAppDb(`subjects-one-${Date.now()}`));
    render(<App deps={{ store, fetchFn: makeFetch(newState()) }} />);
    const list = await screen.findByRole('list', { name: 'Subjects' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(
      screen.getByText(/More subjects appear here when they are published/),
    ).toBeInTheDocument();
  });

  it('reads the configured subjects, ignoring anything malformed', () => {
    expect(configuredSubjects('')).toHaveLength(1);
    expect(configuredSubjects('not json')).toHaveLength(1);
    expect(
      configuredSubjects(JSON.stringify([A, B, { subjectId: 'x' }, { ...A }])).map(
        (s) => s.subjectId,
      ),
    ).toEqual(['mathematics', 'testing']);
  });
});
