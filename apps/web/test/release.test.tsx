import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { answerOnScreen, currentPracticeItem, mount, newState } from './helpers';
import { RELEASE_ID, manifest } from './fake-network';

async function answerOne(state: ReturnType<typeof newState>) {
  const user = userEvent.setup();
  const { store } = await mount(state, '#/practise/QE2');
  await user.click(await screen.findByRole('button', { name: 'Start session' }));
  await answerOnScreen(user, await currentPracticeItem(store), true);
  await user.click(screen.getByRole('button', { name: 'Check answer' }));
  await screen.findByRole('status');
  return store;
}

describe('M4: evidence names the release it was answered under', () => {
  it('stores and sends the pack’s release id and version with every answer', async () => {
    const state = { ...newState(), bodies: [] as Record<string, unknown>[] };
    const store = await answerOne(state);
    await waitFor(() => expect(state.bodies).toHaveLength(1));
    expect(state.bodies[0]).toMatchObject({
      releaseId: RELEASE_ID,
      packVersion: manifest.packVersion,
    });
    expect((await store.allEvidence())[0]).toMatchObject({ releaseId: RELEASE_ID });
  });

  it('keeps a record the server cannot yet place and sends it again; the answer is never lost or counted twice', async () => {
    let attempts = 0;
    const state = {
      ...newState(),
      verdict: () =>
        ++attempts === 1
          ? { status: 'release_mismatch', reasonCode: 'release_not_live', retryable: true }
          : { serverCorrect: true, trust: 'P', eligibility: 'eligible' },
    };
    const store = await answerOne(state);
    await waitFor(() => expect(attempts).toBe(1));
    expect(await store.unsynced(10)).toHaveLength(1);
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(async () => expect(await store.unsynced(10)).toHaveLength(0));
    expect(attempts).toBe(2);
    expect((await store.allEvidence())[0]?.verification).toMatchObject({ trust: 'P' });
  });

  it('parks a record whose release the server will not use, with the reason, and never marks it as verified', async () => {
    const state = {
      ...newState(),
      verdict: () => ({
        status: 'release_mismatch',
        reasonCode: 'release_withdrawn',
        retryable: false,
      }),
    };
    const store = await answerOne(state);
    await waitFor(async () =>
      expect((await store.allEvidence())[0]?.rejectedReason).toBe('release_withdrawn'),
    );
    expect(await store.unsynced(10)).toHaveLength(0);
    expect((await store.allEvidence())[0]?.verification).toBeUndefined();
  });
});
