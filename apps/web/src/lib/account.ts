import type { AuthResponse } from '@chordially/contracts';
import { ApiError } from './api';
import type { ApiClient } from './api';
import type { LocalStore } from './db';
import { renewProfile, storedProfile } from './session';

/** What the device remembers about the last signed-in account. Not a secret: it only names who to expect. */
export interface AccountHint {
  accountId: string;
  email: string;
}
export const HINT_KEY = 'accountHint';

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
