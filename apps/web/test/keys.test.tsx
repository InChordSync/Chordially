import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { LocalStore, openAppDb } from '../src/lib/db';
import { loadKeys, loadPack } from '../src/lib/pack';
import { ApiClient } from '../src/lib/api';
import { currentPracticeItem, answerOnScreen, mount, newState } from './helpers';
import { keys, makeFetch, manifest } from './fake-network';
import type { FakeState } from './fake-network';

const fresh = async (name: string) => new LocalStore(await openAppDb(`${name}-${Date.now()}`));
const OTHER = 'f'.repeat(64);
const staleCopy = () => keys.map((k) => ({ ...k }));

async function loaded(state: FakeState, store: LocalStore) {
  const fetchFn = makeFetch(state);
  const pack = await loadPack(store, fetchFn);
  return { pack, api: new ApiClient(() => 't', fetchFn) };
}

describe('M3: answer keys are only used with the content they belong to', () => {
  it('uses cached keys whose hash matches the pack, with no request at all', async () => {
    const store = await fresh('match');
    await store.set('keys', { contentHash: manifest.contentHash, keys });
    const state = newState();
    const { pack, api } = await loaded(state, store);
    state.online = false;
    const result = await loadKeys(store, api, pack);
    expect(result.stale).toBe(false);
    expect(result.keys?.size).toBe(keys.length);
  });

  it('rejects cached keys for different content when the keys request succeeds with the right ones, and replaces them', async () => {
    const store = await fresh('replace');
    await store.set('keys', { contentHash: OTHER, keys: staleCopy() });
    const { pack, api } = await loaded(newState(), store);
    const result = await loadKeys(store, api, pack);
    expect(result.stale).toBe(false);
    expect((await store.get<{ contentHash: string }>('keys'))?.contentHash).toBe(
      manifest.contentHash,
    );
  });

  it('never falls back to old keys when the request fails: they are unavailable and reported stale', async () => {
    const store = await fresh('failed');
    await store.set('keys', { contentHash: OTHER, keys: staleCopy() });
    const state = newState();
    const { pack, api } = await loaded(state, store);
    for (const break_ of [{ online: false }, { failKeys: true }]) {
      Object.assign(state, { online: true, failKeys: false }, break_);
      expect(await loadKeys(store, api, pack)).toEqual({ keys: null, stale: true });
    }
  });

  it('asks for the keys of the pack’s own unit, and keeps them apart from the primary unit’s', async () => {
    const store = await fresh('other-unit');
    const asked: string[] = [];
    const inner = makeFetch(newState());
    const other = { ...manifest, unitId: 'chemistry.atoms', subjectId: 'chemistry' };
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/v1/pack/keys')) {
        asked.push(url);
        return new Response(
          JSON.stringify({ packVersion: other.packVersion, contentHash: other.contentHash, keys }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return inner(input, init);
    }) as typeof fetch;
    const api = new ApiClient(() => 't', fetchFn);
    const pack = { ...(await loadPack(store, inner)), manifest: other };
    await store.set('keys', { contentHash: OTHER, keys: staleCopy() });
    const result = await loadKeys(store, api, pack);
    expect(result.stale).toBe(false);
    expect(asked).toEqual(['/v1/pack/keys?subjectId=chemistry&unitId=chemistry.atoms']);
    expect((await store.get<{ contentHash: string }>('keys:chemistry.atoms'))?.contentHash).toBe(
      other.contentHash,
    );
    // The primary unit's cached keys are untouched.
    expect((await store.get<{ contentHash: string }>('keys'))?.contentHash).toBe(OTHER);
  });

  it('refuses a download for other content than the pack in use, and does not store it', async () => {
    const store = await fresh('moved');
    const state = { ...newState(), keysHash: OTHER };
    const { pack, api } = await loaded(state, store);
    expect(await loadKeys(store, api, pack)).toEqual({ keys: null, stale: true });
    expect(await store.get('keys')).toBeUndefined();
  });

  it('reports plainly missing keys as not stale', async () => {
    const store = await fresh('none');
    const state = { ...newState(), failKeys: true };
    const { pack, api } = await loaded(state, store);
    expect(await loadKeys(store, api, pack)).toEqual({ keys: null, stale: false });
  });
});

describe('M3: the app tells the learner to reconnect and recovers when it does', () => {
  it('cached matching keys keep Practise working fully offline', async () => {
    const user = userEvent.setup();
    const store = await fresh('app-match');
    await store.set('keys', { contentHash: manifest.contentHash, keys });
    const state = newState();
    await mount(state, '#/practise/QE2', store); // loads the pack online once
    await screen.findByRole('button', { name: 'Start session' });
    state.online = false;
    await user.click(screen.getByRole('button', { name: 'Start session' }));
    const id = await currentPracticeItem(store);
    await answerOnScreen(user, id, true);
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(screen.queryByText(/older content/)).not.toBeInTheDocument();
  });

  it('keys for other content are not used: the screen says so, nothing can be started, and reconnecting fixes it', async () => {
    const store = await fresh('app-stale');
    await store.set('keys', { contentHash: OTHER, keys: staleCopy() });
    const state = { ...newState(), failKeys: true };
    await mount(state, '#/practise/QE2', store);
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(
      'The answer keys on this device are for older content, so they are not used. Reconnect to download the keys for the current content, then start practising.',
    );
    expect(screen.getByRole('button', { name: 'Start session' })).toBeDisabled();
    state.failKeys = false;
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Start session' })).toBeEnabled();
  });

  it('shows the same notice on Exam prep and in a lesson check, and never marks against the old keys', async () => {
    const store = await fresh('app-stale-2');
    await store.set('keys', { contentHash: OTHER, keys: staleCopy() });
    const state = { ...newState(), failKeys: true };
    const view = await mount(state, '#/exam', store);
    expect(await screen.findByRole('alert')).toHaveTextContent(/older content.*start a paper/);
    expect(screen.getByRole('button', { name: 'Start mock paper' })).toBeDisabled();
    view.unmount();
    await mount(state, '#/learn/QE1', store);
    await screen.findByRole('heading', { level: 1 });
    const user = userEvent.setup();
    await user.click(
      within(screen.getByRole('navigation', { name: 'Lesson steps' })).getByRole('link', {
        name: 'Check your understanding',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/older content.*check your answers/);
    expect((await store.allEvidence()).length).toBe(0);
  });
});
