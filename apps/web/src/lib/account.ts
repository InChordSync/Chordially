import type { AuthResponse } from '@chordially/contracts';
import { ApiError } from './api';
import type { ApiClient } from './api';
import type { LocalStore } from './db';
import {
  HINT_KEY,
  ensureDeviceId,
  guestIdentityForClaim,
  renewProfile,
  storedProfile,
  withDeviceIdentity,
} from './session';
import type { Profile } from './session';

/** What the device remembers about the last signed-in account. Not a secret: it only names who to expect. */
export interface AccountHint {
  accountId: string;
  email: string;
}
export { HINT_KEY };

/** The access token and who it is for. Held in memory only: it is never written to browser storage. */
export interface AccountSession {
  token: string;
  expiresAt: string;
  profileId: string;
  accountId: string;
  email: string;
}

export const toSession = (r: AuthResponse): AccountSession => ({
  token: r.token,
  expiresAt: r.expiresAt,
  profileId: r.profileId,
  accountId: r.account.id,
  email: r.account.email,
});

export type MergeNote = 'merged' | 'nothing_to_merge' | 'not_attached';

/**
 * A live guest credential for this device, renewed first if it has expired. Undefined when the device has none to prove.
 * A credential the server refuses is not an error here: the learner just signs in without attaching guest data.
 */
export async function guestProof(store: LocalStore, api: ApiClient, deviceId: string) {
  const stored = await storedProfile(store);
  if (!stored) return undefined;
  if (new Date(stored.expiresAt).getTime() > Date.now()) return stored;
  return renewProfile(store, api, deviceId);
}

/**
 * One sign-in or registration at a time claims this device: the guest identity is settled first, and whether another
 * learner is signed in here is read from the device itself, so a second tab cannot slip in between.
 */
export function claimDevice<T>(
  store: LocalStore,
  api: ApiClient,
  email: string,
  work: (claim: { deviceId: string; guest?: Profile }) => Promise<T>,
): Promise<T> {
  return withDeviceIdentity(store, async () => {
    const hint = await store.get<AccountHint>(HINT_KEY);
    if (hint && hint.email !== email)
      throw new ApiError(409, 'Another account was signed in on this device', 'other_account');
    const guest = hint ? undefined : await guestIdentityForClaim(store, api);
    return work({ deviceId: await ensureDeviceId(store), ...(guest ? { guest } : {}) });
  });
}

/**
 * After the server has accepted a sign-in: attaches this device's guest history to the account (the server checks the
 * proof and decides), registers this device, and drops the guest credential once the account owns that history.
 */
export async function attachDevice(
  store: LocalStore,
  api: ApiClient,
  deviceId: string,
  opts: { guestAlreadyLinked: boolean; guestToken?: string },
): Promise<MergeNote> {
  let note: MergeNote = 'nothing_to_merge';
  if (opts.guestAlreadyLinked) {
    await store.del('profile');
    note = 'merged';
  } else if (opts.guestToken) {
    try {
      await api.mergeGuest(opts.guestToken);
      await store.del('profile');
      note = 'merged';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // The server refused the proof or the attach (e.g. the profile already belongs to another account).
      note = 'not_attached';
    }
  }
  // Answers made on this device must be verifiable under the account: the device has to be one of its own.
  await api.registerDevice(deviceId).catch((e: unknown) => {
    if (!(e instanceof ApiError)) throw e;
  });
  return note;
}

/**
 * Completes a claim the connection interrupted after the server had accepted the sign-in: the guest history is attached
 * and the device registered. A guest credential still stored while signed in can only be that sign-in's own, because
 * signing out erases it and none is created while signed in. A network failure is thrown so the next sync tries again.
 */
export function finishClaim(store: LocalStore, api: ApiClient): Promise<void> {
  return withDeviceIdentity(store, async () => {
    if (!(await storedProfile(store))) return;
    const deviceId = await ensureDeviceId(store);
    const guest = await guestProof(store, api, deviceId);
    if (guest) {
      try {
        await api.mergeGuest(guest.token);
      } catch (error) {
        const temporary =
          !(error instanceof ApiError) || error.status === 429 || error.status >= 500;
        if (temporary) throw error;
      }
    }
    await store.del('profile');
    await api.registerDevice(deviceId).catch((e: unknown) => {
      if (!(e instanceof ApiError)) throw e;
    });
  });
}
