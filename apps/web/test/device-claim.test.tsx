import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { claimDevice } from '../src/lib/account';
import { ApiClient } from '../src/lib/api';
import { LocalStore, openAppDb } from '../src/lib/db';
import type { LocalEvidence } from '../src/lib/db';
import { HINT_KEY, ensureDeviceId, ensureProfile } from '../src/lib/session';
import { makeFetch, newAccounts } from './fake-network';
import type { FakeAccounts } from './fake-network';
import { items, mount, newState } from './helpers';
import type { NetState } from './helpers';

const PASSWORD = 'a-long-enough-password';
const A = 'a@example.test';
const B = 'b@example.test';

type State = NetState & { accounts: FakeAccounts };
const server = (): State => {
  const state = newState() as State;
  state.accounts = newAccounts();
  state.accounts.owners = new Map();
  for (const email of [A, B])
    state.accounts.users.set(email, { id: `id-${email}`, password: PASSWORD });
  return state;
};
const calls = (state: State, url: string) => state.accounts.log.filter((l) => l.url === url);

async function answer(store: LocalStore) {
  const id = crypto.randomUUID();
  await store.addEvidence({
    evidenceId: id,
    deviceId: (await store.get<string>('deviceId')) as string,
    deviceSeq: await store.nextSeq(),
    itemId: items.find((i) => i.bank === 'main')!.id,
    packVersion: '1',
    mode: 'practise',
    response: 'a',
    assisted: false,
    guessed: false,
    presentedAt: new Date().toISOString(),
    answeredAt: new Date().toISOString(),
    activeMs: 5000,
    deviceNow: new Date().toISOString(),
    correct: true,
    misconceptionId: null,
    synced: 0,
  } as LocalEvidence);
  return id;
}

type User = ReturnType<typeof userEvent.setup>;
async function submit(user: User, email: string) {
  await user.type(await screen.findByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Password'), PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}
const signedIn = () => screen.findByRole('heading', { name: 'Signed in' });
async function signOut(user: User) {
  await user.click(await screen.findByRole('button', { name: 'Sign out' }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sign out' }),
  );
}

/** The device belongs to `email`, nothing says otherwise, and an answer made now arrives once, from that learner. */
async function ownsTheDevice(
  state: State,
  store: LocalStore,
  email: string,
  queued: string[] = [],
) {
  const device = (await store.get<string>('deviceId')) as string;
  await waitFor(() => expect(state.accounts.owners?.get(device)).toBe(email));
  const ids = [...queued, await answer(store)];
  window.dispatchEvent(new Event('online'));
  await waitFor(async () => expect(await store.unsynced(10)).toHaveLength(0));
  // Once each: from the learner, or from the guest they were a moment ago, whose history they then took with them.
  for (const id of ids) {
    const from = state.accounts.acceptedFrom.get(id) ?? [];
    expect(from).toHaveLength(1);
    expect([email, ...state.accounts.merged]).toContain(from[0]);
  }
  expect(screen.queryByText(/This device was unlinked/)).not.toBeInTheDocument();
}

describe('claiming a device after signing out', () => {
  it('waits for the new guest identity before the next learner signs in', async () => {
    const user = userEvent.setup();
    const state = server();
    const { store } = await mount(state, '#/account');
    await submit(user, A);
    await signedIn();
    const first = await store.get<string>('deviceId');

    // The server creates the next guest at once, but its reply is slow.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    state.around = async (url, send) => {
      const response = await send();
      if (url === '/v1/profiles') await held;
      return response;
    };
    const before = calls(state, '/v1/profiles').length;
    await signOut(user);
    await waitFor(() => expect(calls(state, '/v1/profiles').length).toBe(before + 1));
    await submit(user, B);
    await new Promise((r) => setTimeout(r, 100));
    expect(calls(state, '/v1/auth/login')).toHaveLength(1);
    release();
    await signedIn();

    await ownsTheDevice(state, store, B);
    // Nothing of the first learner moved: their device is still theirs, and it is not this one.
    expect(state.accounts.owners?.get(first as string)).toBe(A);
    expect(await store.get('deviceId')).not.toBe(first);
  });

  it('takes a new identity when the reply that created the guest was lost, and keeps the queued answer', async () => {
    const user = userEvent.setup();
    const state = server();
    let lost = false;
    state.around = async (url, send) => {
      const response = await send();
      if (url === '/v1/profiles' && !lost) {
        lost = true;
        throw new TypeError('the connection dropped');
      }
      return response;
    };
    const { store } = await mount(state, '#/account');
    await screen.findByText(/using Chordially as a guest/i);
    const orphan = (calls(state, '/v1/profiles')[0]!.body as { deviceId: string }).deviceId;
    const queued = await answer(store);
    await submit(user, B);
    await signedIn();
    await ownsTheDevice(state, store, B, [queued]);
    expect(await store.get('deviceId')).not.toBe(orphan);
  });

  it('does not sign in while the guest identity cannot be reached, and succeeds on the next try', async () => {
    const user = userEvent.setup();
    const state = server();
    let down = true;
    state.around = async (url, send) => {
      if (url === '/v1/profiles' && down) throw new TypeError('offline');
      return send();
    };
    const { store } = await mount(state, '#/account');
    await screen.findByText(/using Chordially as a guest/i);
    const queued = await answer(store);
    await submit(user, B);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(calls(state, '/v1/auth/login')).toHaveLength(0);
    expect(await store.unsynced(10)).toHaveLength(1);
    down = false;
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await signedIn();
    await ownsTheDevice(state, store, B, [queued]);
  });

  it('finishes merging the guest later when the connection dropped during sign-in', async () => {
    const user = userEvent.setup();
    const state = server();
    let dropped = false;
    state.around = async (url, send) => {
      if (url === '/v1/auth/merge-device' && !dropped) {
        dropped = true;
        throw new TypeError('the connection dropped');
      }
      return send();
    };
    const { store } = await mount(state, '#/account');
    await screen.findByText(/using Chordially as a guest/i);
    const queued = await answer(store);
    await submit(user, B);
    await signedIn();
    await ownsTheDevice(state, store, B, [queued]);
    expect(await store.get('profile')).toBeUndefined();
  });
});

describe('claiming and recovering at the same moment', () => {
  const api = (state: State) => new ApiClient(() => undefined, makeFetch(state));
  const fresh = async () => new LocalStore(await openAppDb(`claim-${crypto.randomUUID()}`));

  it('lets one of two simultaneous sign-ins claim the device and refuses the other', async () => {
    const state = server();
    const store = await fresh();
    const entered: string[] = [];
    const claim = (email: string) =>
      claimDevice(store, api(state), email, async ({ deviceId }) => {
        await new Promise((r) => setTimeout(r, 20));
        await store.set(HINT_KEY, { accountId: `id-${email}`, email });
        entered.push(email);
        return deviceId;
      });
    const [first, second] = await Promise.allSettled([claim(A), claim(B)]);
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: { title: 'other_account' } });
    expect(entered).toEqual([A]);
  });

  it('creates one guest for many callers, and none once the device is signed in', async () => {
    const state = server();
    const store = await fresh();
    const client = api(state);
    const deviceId = await ensureDeviceId(store);
    await Promise.all([
      claimDevice(store, client, A, () => Promise.resolve()),
      ensureProfile(store, client, deviceId),
      claimDevice(store, client, A, () => Promise.resolve()),
      ensureProfile(store, client, deviceId),
    ]);
    expect(calls(state, '/v1/profiles')).toHaveLength(1);
    await store.set(HINT_KEY, { accountId: `id-${A}`, email: A });
    await store.del('profile');
    expect(await ensureProfile(store, client, deviceId, { force: true })).toBeUndefined();
    expect(calls(state, '/v1/profiles')).toHaveLength(1);
    expect(await store.get('deviceId')).toBe(deviceId);
  });
});
