import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalStore, openAppDb } from '../src/lib/db';
import { LEARNER_KEY } from '../src/lib/learner';
import type { LearnerState } from '../src/lib/learner';
import { resetUpdate, updateReady } from '../src/lib/sw-update';
import { STORAGE_FAILED, startupMessage } from '../src/state';
import { file } from './fake-network';
import { answerOnScreen, currentPracticeItem, mount, newState, ready } from './helpers';

afterEach(() => {
  vi.restoreAllMocks();
  resetUpdate();
});

async function answerOnePractice(store: LocalStore) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Start session' }));
  const id = await currentPracticeItem(store);
  await answerOnScreen(user, id, true);
  await user.click(screen.getByRole('button', { name: 'Check answer' }));
  return id;
}

describe('L8 sync retries', () => {
  it('retries a temporary server failure on its own, says so, and settles the answer once', async () => {
    // The shortest backoff, so the test does not wait long: half the base delay.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const state = { ...newState(), ingestFailures: [503], ingestStatuses: [] as number[] };
    const { store } = await mount(state, '#/practise/QE2');
    await answerOnePractice(store);
    await waitFor(() => expect(state.ingestStatuses).toEqual([503]));
    // The sync notices live outside the focused practice screen.
    act(() => {
      window.location.hash = '#/';
    });
    expect(await screen.findByText(/trying again automatically/)).toBeInTheDocument();
    expect(await store.unsynced(10)).toHaveLength(1);
    // No new answer and no reconnect: the scheduled retry alone delivers it.
    await waitFor(() => expect(state.ingestStatuses).toEqual([503, 200]), { timeout: 4000 });
    await waitFor(async () => expect(await store.unsynced(10)).toHaveLength(0));
    expect(state.ingested).toHaveLength(1);
    await waitFor(() =>
      expect(screen.queryByText(/trying again automatically/)).not.toBeInTheDocument(),
    );
  });

  it('parks an answer the server refuses outright, tells the learner, and does not retry it', async () => {
    const state = { ...newState(), ingestFailures: [422, 422], ingestStatuses: [] as number[] };
    const { store } = await mount(state, '#/practise/QE2');
    await answerOnePractice(store);
    act(() => {
      window.location.hash = '#/';
    });
    expect(await screen.findByTestId('sync-rejected')).toHaveTextContent(
      /1 answer was not accepted/,
    );
    const [row] = await store.allEvidence();
    expect(row).toMatchObject({ synced: 1, rejectedReason: 'http_422' });
    expect(row?.verification).toBeUndefined();
    const calls = state.ingestStatuses.length;
    await new Promise((r) => setTimeout(r, 1500));
    expect(state.ingestStatuses).toHaveLength(calls);
    expect(state.ingested).toHaveLength(0);
  });
});

describe('L8 storage failures', () => {
  it('says so when an answer cannot be saved on the device, and records nothing', async () => {
    const state = newState();
    const { store } = await mount(state, '#/practise/QE2');
    vi.spyOn(store, 'addEvidence').mockRejectedValue(
      new DOMException('full', 'QuotaExceededError'),
    );
    await answerOnePractice(store);
    expect((await screen.findAllByText(STORAGE_FAILED)).length).toBeGreaterThan(0);
    expect(await store.allEvidence()).toHaveLength(0);
    expect(state.ingested).toHaveLength(0);
  });

  it('explains a start where the browser refuses storage, without claiming the lessons are available', () => {
    expect(startupMessage('storage', new Error('blocked'), true)).toMatch(
      /would not let Chordially save/,
    );
    expect(startupMessage('pack', new Error('x'), false)).toMatch(/not on this device yet/);
    expect(startupMessage('pack', new Error('x'), true)).toMatch(
      /could not be downloaded completely/,
    );
  });
});

describe('L8 pack downloads', () => {
  it('never uses a partly downloaded pack, and says the lessons are not available yet', async () => {
    const items = JSON.stringify(file('items'));
    const state = { ...newState(), contentFiles: { items: items.slice(0, items.length / 2) } };
    await mount(state, '#/');
    expect(await screen.findByRole('heading', { name: 'Could not start' })).toBeInTheDocument();
    expect(screen.getByText(/could not be downloaded completely/)).toBeInTheDocument();
  });

  it('keeps the last verified pack when a later download fails its hash check', async () => {
    const state = newState();
    const first = await mount(state, '#/');
    await ready();
    await waitFor(async () => expect(await first.store.get('pack')).toBeTruthy());
    first.unmount();
    const items = file('items');
    items.items[0].stem = `${items.items[0].stem} (tampered)`;
    await mount({ ...state, contentFiles: { items: JSON.stringify(items) } }, '#/', first.store);
    await ready();
    expect(screen.queryByRole('heading', { name: 'Could not start' })).not.toBeInTheDocument();
    expect(JSON.stringify(await first.store.get('pack'))).not.toContain('(tampered)');
  });
});

describe('L8 app updates', () => {
  it('offers a waiting version and activates it only after local writes are flushed', async () => {
    const state = newState();
    await mount(state, '#/');
    await ready();
    const activate = vi.fn(() => Promise.resolve());
    act(() => updateReady(activate));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Update now' }));
    await waitFor(() => expect(activate).toHaveBeenCalledWith(true));
  });

  it('never offers to update during an exam', async () => {
    const store = new LocalStore(await openAppDb(`update-exam-${Date.now()}`));
    const unit = file('unit');
    const set = unit.examSets[0];
    const exam = {
      id: crypto.randomUUID(),
      setId: set.id,
      title: set.title,
      itemIds: set.itemIds,
      durationMs: set.durationMinutes * 60_000,
      startedAt: Date.now() - 60_000,
      index: 0,
      answers: {},
      flags: [],
      touched: {},
      evidenceIds: Object.fromEntries(
        (set.itemIds as string[]).map((id) => [id, crypto.randomUUID()]),
      ),
      status: 'active',
      packVersion: file('manifest').packVersion,
      contentHash: file('manifest').contentHash,
    };
    await store.set(LEARNER_KEY, { lessons: {}, practice: [], exams: [exam] } as LearnerState);
    await mount(newState(), '#/', store);
    await ready();
    act(() => updateReady(() => Promise.resolve()));
    expect(await screen.findByTestId('update-ready')).toHaveTextContent(
      /after you submit your exam/,
    );
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
  });
});
