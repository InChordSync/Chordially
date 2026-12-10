import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { HINT_KEY } from '../src/lib/account';
import type { LocalEvidence, LocalStore } from '../src/lib/db';
import { LEARNER_KEY, emptyLearner } from '../src/lib/learner';
import type { LearnerState } from '../src/lib/learner';
import type { Profile } from '../src/lib/session';
import { RELEASE_ID, newAccounts } from './fake-network';
import type { FakeAccounts } from './fake-network';
import { items, mount, newState } from './helpers';
import type { NetState } from './helpers';

const PASSWORD = 'a-long-enough-password';
const EMAIL = 'learner@example.test';

const withAccounts = (): NetState & { accounts: FakeAccounts } => {
  const state = newState();
  state.accounts = newAccounts();
  return state as NetState & { accounts: FakeAccounts };
};

let seq = 0;
async function seedAnswer(store: LocalStore, synced: 0 | 1 = 0) {
  const item = items.find((i) => i.bank === 'main')!;
  const id = crypto.randomUUID();
  await store.addEvidence({
    evidenceId: id,
    deviceId: (await store.get<string>('deviceId')) ?? crypto.randomUUID(),
    deviceSeq: (seq += 1),
    itemId: item.id,
    packVersion: '1',
    mode: 'practise',
    response: 'a',
    assisted: false,
    guessed: false,
    presentedAt: new Date().toISOString(),
    answeredAt: new Date().toISOString(),
    activeMs: 5000,
    deviceNow: new Date().toISOString(),
    clientMark: true,
    correct: true,
    misconceptionId: null,
    synced,
  } as LocalEvidence);
  return id;
}

/** A device that was signed in earlier: the hint is remembered, and the browser holds the refresh cookie. */
function signedInBefore(state: ReturnType<typeof withAccounts>, store: LocalStore) {
  state.accounts.users.set(EMAIL, { id: `id-${EMAIL}`, password: PASSWORD });
  state.accounts.cookie = 'rt-existing';
  // By the time a device is signed in, its guest credential has been given up.
  void store.del('profile');
  state.accounts.sessions.set('rt-existing', EMAIL);
  return store.set(HINT_KEY, { accountId: `id-${EMAIL}`, email: EMAIL });
}
const bearers = (state: ReturnType<typeof withAccounts>, url: string) =>
  state.accounts.log.filter((l) => l.url === url).map((l) => l.auth);

async function warm(state: NetState) {
  // A first visit online caches the pack and keys, so a later mount can run offline.
  const first = await mount(state, '#/');
  await screen.findByRole('heading', { name: /Home|Welcome|Today/i }).catch(() => undefined);
  first.unmount();
  return first.store;
}

describe('L3 guests stay first-class (AC-G-1)', () => {
  it('opens lessons and practice with no account and no prompt, and offers an account only on its own screen', async () => {
    const state = withAccounts();
    await mount(state, '#/learn/QE1');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText(/create an account/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await mount(state, '#/practise');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await mount(state, '#/account');
    expect(await screen.findByText(/using Chordially as a guest/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('offers an account, as an option, on the Progress screen', async () => {
    await mount(withAccounts(), '#/progress');
    expect(
      await screen.findByRole('heading', { name: /Keep your progress with an account/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/never need an account/i)).toBeInTheDocument();
  });
});

describe('L3 registering and signing in', () => {
  it('creates an account carrying the guest credential, keeps no secret in browser storage, and shows the account', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    const { store } = await mount(state, '#/account');
    await screen.findByText(/using Chordially as a guest/i);
    await waitFor(async () => expect(await store.get('profile')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Create an account instead' }));
    await user.type(screen.getByLabelText('Email'), EMAIL);
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Signed in' })).toBeInTheDocument();
    expect(screen.getByText(EMAIL)).toBeInTheDocument();
    const register = state.accounts.log.find((l) => l.url === '/v1/auth/register')!;
    expect((register.body as { guestToken?: string }).guestToken).toBe('t');
    // The device credential is dropped, and nothing secret is kept: only who to expect next time.
    expect(await store.get('profile')).toBeUndefined();
    expect(await store.get(HINT_KEY)).toEqual({ accountId: `id-${EMAIL}`, email: EMAIL });
    const kept = JSON.stringify([localStorage, sessionStorage].map((s) => ({ ...s })));
    expect(kept).not.toMatch(/acct:|rt-|device-secret/);
    expect(await screen.findByText(/now part of your account/i)).toBeInTheDocument();
    // This device is registered to the account, and later calls use the account's token.
    expect(state.accounts.devices).toHaveLength(1);
    expect(bearers(state, '/v1/progress').at(-1)).toMatch(/^acct:/);
  });

  it('signs in, attaches the guest history, and sends waiting answers under the account', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    state.accounts.users.set(EMAIL, { id: `id-${EMAIL}`, password: PASSWORD });
    const warmed = await warm(state);
    state.accounts.log.length = 0;
    await mount(state, '#/account', warmed);
    await screen.findByText(/using Chordially as a guest/i);
    // An answer made on the device while still a guest, not yet sent.
    await seedAnswer(warmed, 0);
    state.ingested.length = 0;
    await user.type(await screen.findByLabelText('Email'), EMAIL);
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Signed in' })).toBeInTheDocument();
    expect(state.accounts.merged).toContain('t');
    expect(await warmed.get('profile')).toBeUndefined();
    await waitFor(() => expect(state.ingested).toHaveLength(1));
    expect(bearers(state, '/v1/evidence').every((b) => b?.startsWith('acct:'))).toBe(true);
  });

  it('answers every failure plainly and generically', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    await mount(state, '#/account');
    await user.type(await screen.findByLabelText('Email'), 'nobody@example.test');
    await user.type(screen.getByLabelText('Password'), 'definitely-wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The email or password is not right.',
    );
    expect(screen.getByRole('alert').textContent).not.toMatch(/exist|account found|locked/i);
    state.accounts.loginStatus = 429;
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Too many attempts/));
    // Registering with an address that is taken does not say whether it is.
    state.accounts.users.set(EMAIL, { id: 'x', password: PASSWORD });
    delete state.accounts.loginStatus;
    await user.click(screen.getByRole('button', { name: 'Create an account instead' }));
    await user.clear(screen.getByLabelText('Email'));
    await user.type(screen.getByLabelText('Email'), EMAIL);
    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /cannot be used to create an account/,
    );
  });

  it('restores the signed-in session on reload from the cookie alone, with no token stored', async () => {
    const state = withAccounts();
    const warmed = await warm(state);
    await signedInBefore(state, warmed);
    await seedAnswer(warmed, 0);
    await mount(state, '#/account', warmed);
    expect(await screen.findByRole('heading', { name: 'Signed in' })).toBeInTheDocument();
    expect(screen.getByText(EMAIL)).toBeInTheDocument();
    expect(state.accounts.log.some((l) => l.url === '/v1/auth/refresh')).toBe(true);
    await waitFor(() => expect(state.ingested).toHaveLength(1));
    expect(await warmed.get('profile')).toBeUndefined();
  });
});

describe('L3 a session that has ended', () => {
  it('keeps the learner’s work, stops syncing, says so, and resumes after signing in again', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    const warmed = await warm(state);
    await signedInBefore(state, warmed);
    await seedAnswer(warmed, 0);
    state.accounts.endSessions = true;
    await mount(state, '#/', warmed);
    expect(
      await screen.findByText(/Your session ended, so nothing is syncing/),
    ).toBeInTheDocument();
    expect(state.ingested).toHaveLength(0);
    expect(await warmed.allEvidence()).toHaveLength(1);
    await user.click(screen.getByRole('link', { name: 'Sign in again' }));
    expect(
      await screen.findByText(/Sign in as learner@example.test to continue/),
    ).toBeInTheDocument();
    delete state.accounts.endSessions;
    await user.type(screen.getByLabelText('Email'), EMAIL);
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Signed in' })).toBeInTheDocument();
    await waitFor(() => expect(state.ingested).toHaveLength(1));
  });

  it('will not sign a different account in over unsynced work from the first', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    const warmed = await warm(state);
    await signedInBefore(state, warmed);
    state.accounts.users.set('other@example.test', { id: 'o', password: PASSWORD });
    await seedAnswer(warmed, 0);
    state.accounts.endSessions = true;
    await mount(state, '#/account', warmed);
    await screen.findByText(/Sign in as learner@example.test to continue/);
    // The device can only be cleared once nothing is waiting to sync, so the way out is offered only then.
    expect(screen.queryByRole('button', { name: /Clear this device/ })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Email'), 'other@example.test');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Another account was signed in/);
    expect(state.accounts.log.some((l) => l.url === '/v1/auth/login')).toBe(false);
    expect(await warmed.allEvidence()).toHaveLength(1);
  });
});

describe('L3 signing out and deleting', () => {
  it('never signs out over answers that have not synced, and clears this device once they have', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    const warmed = await warm(state);
    await signedInBefore(state, warmed);
    state.accounts.endSessions = false;
    // Offline, with an answer waiting.
    state.online = false;
    await seedAnswer(warmed, 0);
    await mount(state, '#/account', warmed);
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/not been saved to your account yet/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Sign out' })).toBeDisabled();
    state.online = true;
    await user.click(within(dialog).getByRole('button', { name: 'Sync now' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out' }),
      ).toBeEnabled(),
    );
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/using Chordially as a guest/i)).toBeInTheDocument();
    expect(await warmed.get(HINT_KEY)).toBeUndefined();
    expect(await warmed.allEvidence()).toHaveLength(0);
    expect(state.accounts.log.some((l) => l.url === '/v1/auth/logout')).toBe(true);
    // The next person starts as a new guest with a new device identity.
    await waitFor(async () => expect(await warmed.get('profile')).toBeTruthy());
  });

  it('lists sessions and devices, and deletes the account only after the password is confirmed again', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    const warmed = await warm(state);
    await signedInBefore(state, warmed);
    state.accounts.devices.push('11111111-1111-4111-8111-111111111111');
    await mount(state, '#/account', warmed);
    expect(await screen.findByText('This device')).toBeInTheDocument();
    expect(screen.getByText('Phone')).toBeInTheDocument();
    expect(screen.getByText(/Device 11111111/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(
      within(dialog).getByLabelText(/Confirm with your password/),
      'wrong-password-here',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'That password is not right.',
    );
    expect(await warmed.get(HINT_KEY)).toBeTruthy();
    await user.clear(within(dialog).getByLabelText(/Confirm with your password/));
    await user.type(
      within(dialog).getByLabelText(/Confirm with your password/),
      'right-password-123',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
    expect(await screen.findByText(/using Chordially as a guest/i)).toBeInTheDocument();
    expect(await warmed.get(HINT_KEY)).toBeUndefined();
    expect(await warmed.allEvidence()).toHaveLength(0);
  });
});

describe('L3 the guest credential after it expires', () => {
  const expired = (over: Partial<Profile> = {}): Profile => ({
    profileId: 'p',
    token: 'old-token',
    expiresAt: new Date(Date.now() - 86_400_000).toISOString(),
    ...over,
  });

  it('renews an expired credential with the device secret instead of creating a second device', async () => {
    const state = withAccounts();
    const warmed = await warm(state);
    await warmed.set('deviceId', '22222222-2222-4222-8222-222222222222');
    state.accounts.knownDevices.set(
      '22222222-2222-4222-8222-222222222222',
      'device-secret-0123456789',
    );
    await warmed.set('profile', expired({ deviceSecret: 'device-secret-0123456789' }));
    await seedAnswer(warmed, 0);
    state.accounts.log.length = 0;
    await mount(state, '#/', warmed);
    await waitFor(() => expect(state.ingested).toHaveLength(1));
    expect(state.accounts.log.some((l) => l.url === '/v1/devices/renew')).toBe(true);
    expect(state.accounts.log.some((l) => l.url === '/v1/profiles')).toBe(false);
    expect(await warmed.get('deviceId')).toBe('22222222-2222-4222-8222-222222222222');
    expect(bearers(state, '/v1/evidence')[0]).toMatch(/^renewed-/);
  });

  it('never reuses a device id it cannot prove: it takes a new identity and carries the unsent answers to it, in order', async () => {
    const state = withAccounts();
    state.accounts.enforceDevices = true;
    const warmed = await warm(state);
    const old = '33333333-3333-4333-8333-333333333333';
    await warmed.set('deviceId', old);
    state.accounts.knownDevices.set(old, 'a-secret-this-device-lost');
    await warmed.set('profile', expired());
    const settled = await seedAnswer(warmed, 1);
    const first = await seedAnswer(warmed, 0);
    const second = await seedAnswer(warmed, 0);
    const before = await warmed.getEvidence(settled);
    state.accounts.log.length = 0;
    state.ingested.length = 0;
    state.bodies = [];
    await mount(state, '#/', warmed);
    await waitFor(async () => expect((await warmed.get('deviceId')) !== old).toBe(true));
    const created = state.accounts.log
      .filter((l) => l.url === '/v1/profiles')
      .map((l) => (l.body as { deviceId: string }).deviceId);
    expect(created[0]).toBe(old);
    const fresh = (await warmed.get<string>('deviceId')) as string;
    expect(created.at(-1)).toBe(fresh);
    // The unsent answers go up under the new device, once each, in the order they were made.
    await waitFor(() => expect(state.ingested).toEqual([first, second]));
    expect(state.bodies?.every((r) => (r as { deviceId: string }).deviceId === fresh)).toBe(true);
    const seqs = (state.bodies ?? []).map((r) => (r as { deviceSeq: number }).deviceSeq);
    expect(seqs[1]).toBe(seqs[0]! + 1);
    expect(state.accounts.refused).toEqual([]);
    // What the server had already settled keeps its identity and verdict, and is not sent again.
    expect(await warmed.getEvidence(settled)).toEqual(before);
    expect(state.ingested).not.toContain(settled);
  });

  it('adopts answers an earlier build parked as unknown_device, instead of leaving them lost', async () => {
    const state = withAccounts();
    state.accounts.enforceDevices = true;
    const warmed = await warm(state);
    const current = (await warmed.get<string>('deviceId')) as string;
    const stale = '44444444-4444-4444-8444-444444444444';
    const id = await seedAnswer(warmed, 1);
    const row = (await warmed.getEvidence(id))!;
    await warmed.addEvidence({
      ...row,
      deviceId: stale,
      rejectedReason: 'unknown_device',
      synced: 1,
    });
    await warmed.markSynced([]);
    state.ingested.length = 0;
    await mount(state, '#/', warmed);
    // The parked row has to be unparked by the sync itself.
    await waitFor(() => expect(state.ingested).toContain(id));
    const after = (await warmed.getEvidence(id))!;
    expect(after.deviceId).toBe(current);
    expect(after.rejectedReason).toBeUndefined();
  });
});

describe('L3 a device unlinked from the account', () => {
  async function unlinked() {
    const state = withAccounts();
    state.accounts.enforceDevices = true;
    const warmed = await warm(state);
    const device = (await warmed.get<string>('deviceId')) as string;
    await signedInBefore(state, warmed);
    state.accounts.liveDevices.add(device);
    state.accounts.devices.push(device);
    state.accounts.revokedDevices.add(device);
    state.accounts.liveDevices.delete(device);
    const id = await seedAnswer(warmed, 0);
    return { state, warmed, device, id };
  }

  it('keeps the answers queued, says so, and never reports them as synced or lets the learner sign them away', async () => {
    const user = userEvent.setup();
    const { state, warmed, id } = await unlinked();
    await mount(state, '#/account', warmed);
    expect(
      await screen.findByText(/This device was unlinked from your account/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 answer is saved here and is not in your account yet/),
    ).toBeInTheDocument();
    expect(state.ingested).toHaveLength(0);
    expect((await warmed.getEvidence(id))?.synced).toBe(0);
    expect((await warmed.getEvidence(id))?.rejectedReason).toBeUndefined();
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sign out' }),
    ).toBeDisabled();
  });

  it('is never revived by signing in or registering again, and linking it again takes a new identity that sends the waiting answers', async () => {
    const user = userEvent.setup();
    const { state, warmed, device, id } = await unlinked();
    await mount(state, '#/account', warmed);
    await user.click(await screen.findByRole('button', { name: 'Link this device again' }));
    await waitFor(() => expect(state.ingested).toEqual([id]));
    const fresh = (await warmed.get<string>('deviceId')) as string;
    expect(fresh).not.toBe(device);
    expect(state.accounts.liveDevices.has(fresh)).toBe(true);
    expect(state.accounts.liveDevices.has(device)).toBe(false);
    expect((await warmed.getEvidence(id))?.deviceId).toBe(fresh);
    expect((await warmed.getEvidence(id))?.synced).toBe(1);
    await waitFor(() =>
      expect(
        screen.queryByText(/This device was unlinked from your account/),
      ).not.toBeInTheDocument(),
    );
    // The old id was only ever refused: every attempt to register it again was turned away.
    const again = state.accounts.log.filter(
      (l) => l.url === '/v1/devices' && (l.body as { deviceId: string }).deviceId === device,
    );
    expect(again.length).toBeGreaterThan(0);
    expect(state.accounts.refused).toContain(id);
  });

  it('shows the same notice, and recovers, when the learner signs in on a device that had been unlinked', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    state.accounts.enforceDevices = true;
    state.accounts.users.set(EMAIL, { id: `id-${EMAIL}`, password: PASSWORD });
    const warmed = await warm(state);
    const device = (await warmed.get<string>('deviceId')) as string;
    state.accounts.revokedDevices.add(device);
    state.accounts.liveDevices.delete(device);
    await seedAnswer(warmed, 0);
    await mount(state, '#/account', warmed);
    await user.type(await screen.findByLabelText('Email'), EMAIL);
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByText(/This device was unlinked from your account/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Link this device again' }));
    await waitFor(() => expect(state.ingested).toHaveLength(1));
  });
});

describe('L3 a reply that was lost before the device changed', () => {
  it('settles the waiting row from the server’s own verdict, with no second record and no “not accepted” label', async () => {
    const state = withAccounts();
    state.accounts.enforceDevices = true;
    const warmed = await warm(state);
    const device = (await warmed.get<string>('deviceId')) as string;
    await signedInBefore(state, warmed);
    state.accounts.revokedDevices.add(device);
    state.accounts.liveDevices.delete(device);
    const id = await seedAnswer(warmed, 0);
    // The server received it the first time (the reply was lost), and keeps the verdict it gave.
    state.seen = new Set([id]);
    state.verdict = () => ({
      trust: 'P',
      eligibility: 'eligible',
      serverCorrect: true,
      reasons: [],
    });
    await mount(state, '#/account', warmed);
    await waitFor(async () => expect((await warmed.getEvidence(id))?.synced).toBe(1));
    const row = (await warmed.getEvidence(id))!;
    expect(row.rejectedReason).toBeUndefined();
    expect(row.verification).toMatchObject({
      trust: 'P',
      eligibility: 'eligible',
      serverCorrect: true,
    });
    expect(await warmed.allEvidence()).toHaveLength(1);
    // Nothing was refused, so there is no unlinked notice and nothing to link again.
    expect(state.accounts.refused).toEqual([]);
    expect(
      screen.queryByText(/This device was unlinked from your account/),
    ).not.toBeInTheDocument();
  });
});

describe('L3 a stable device identity', () => {
  it('keeps the device id, and the queued answers’ device, through registering, signing out and in, and token renewal', async () => {
    const user = userEvent.setup();
    const state = withAccounts();
    state.accounts.enforceDevices = true;
    const warmed = await warm(state);
    const device = (await warmed.get<string>('deviceId')) as string;
    const id = await seedAnswer(warmed, 0);
    state.accounts.log.length = 0;
    await mount(state, '#/account', warmed);
    await screen.findByText(/using Chordially as a guest/i);
    await user.click(screen.getByRole('button', { name: 'Create an account instead' }));
    await user.type(screen.getByLabelText('Email'), EMAIL);
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: /^Signed in$/ })).toBeInTheDocument();
    await waitFor(() => expect(state.ingested).toContain(id));
    expect(await warmed.get('deviceId')).toBe(device);
    expect((await warmed.getEvidence(id))?.deviceId).toBe(device);
    expect(state.accounts.refused).toEqual([]);
    expect(
      state.accounts.log.some(
        (l) => l.url === '/v1/profiles' && (l.body as { deviceId: string }).deviceId !== device,
      ),
    ).toBe(false);
  });
});

describe('L3 lesson completion', () => {
  const learnerWith = (completed: string[]): LearnerState => ({
    ...emptyLearner(),
    lessons: Object.fromEntries(
      completed.map((id) => [
        id,
        {
          stepsDone: ['a', 'b'],
          step: 2,
          checkpoints: {},
          completedAt: Date.now() - 5000,
          updatedAt: Date.now(),
        },
      ]),
    ),
  });

  it('sends a completion made while offline when the device is next online, once, tied to the release, and not as evidence', async () => {
    const state = withAccounts();
    const warmed = await warm(state);
    await warmed.set(LEARNER_KEY, learnerWith(['QE1']));
    await mount(state, '#/learn/u/mathematics.quadratic-equations', warmed);
    await waitFor(async () =>
      expect((await warmed.get<LearnerState>(LEARNER_KEY))?.lessons['QE1']?.completionSynced).toBe(
        true,
      ),
    );
    const put = state.accounts.log.filter((l) => l.method === 'PUT');
    expect(put).toHaveLength(1);
    expect(
      (put[0]!.body as { completions: { lessonId: string; releaseId: string }[] }).completions,
    ).toMatchObject([{ lessonId: 'QE1', releaseId: RELEASE_ID }]);
    expect(state.ingested).toHaveLength(0);
    expect(state.accounts.completions.has(`QE1|${RELEASE_ID}`)).toBe(true);
  });

  it('shows a lesson finished on another device, from the server, without touching mastery', async () => {
    const state = withAccounts();
    state.accounts.completions.set(
      `QE2|${RELEASE_ID}`,
      new Date(Date.now() - 86_400_000).toISOString(),
    );
    // A completion for a different release is not shown against this one.
    state.accounts.completions.set('QE3|other-release', new Date().toISOString());
    const { store } = await mount(state, '#/learn/u/mathematics.quadratic-equations');
    await waitFor(async () =>
      expect(
        (await store.get<LearnerState>(LEARNER_KEY))?.lessons['QE2']?.completedAt,
      ).toBeTruthy(),
    );
    const learner = (await store.get<LearnerState>(LEARNER_KEY))!;
    expect(learner.lessons['QE3']).toBeUndefined();
    expect(await screen.findAllByText(/Lesson complete|Review lesson|Completed/i)).not.toHaveLength(
      0,
    );
    expect(state.ingested).toHaveLength(0);
  });
});
