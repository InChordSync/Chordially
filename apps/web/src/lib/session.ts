import type { ApiClient } from './api';
import { ApiError } from './api';
import type { LocalStore } from './db';

/** The guest device credential: kept on the device because a guest has nothing else to prove who they are. */
export interface Profile {
  profileId: string;
  token: string;
  expiresAt: string;
  /** Proves control of this device when the token has expired. Never shown, never sent anywhere but renewal. */
  deviceSecret?: string;
  /** Set only when this device had to start a new identity: the id the caller must use from now on. */
  deviceId?: string;
}

const isNetwork = (e: unknown) => !(e instanceof ApiError);

/** This device's id. Created once, atomically, so concurrent starts (two tabs, a restarted app) always agree on it. */
export const ensureDeviceId = (store: LocalStore): Promise<string> =>
  store.getOrInit('deviceId', () => crypto.randomUUID());

/** Remembers that this device is signed in to an account: not a secret, only who the screen says is signed in. */
export const HINT_KEY = 'accountHint';

const queues = new WeakMap<object, Promise<unknown>>();
/**
 * Runs identity work (renewing a credential, creating a guest identity) one caller at a time, across tabs where the
 * browser has Web Locks and within this page always. Two callers racing would each register the same device id and the
 * loser would be forced onto a new identity for no reason.
 */
function exclusive<T>(store: LocalStore, work: () => Promise<T>): Promise<T> {
  const run = () =>
    typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('chordially-device-identity', work)
      : work();
  const next = (queues.get(store) ?? Promise.resolve()).then(run, run);
  queues.set(
    store,
    next.catch(() => undefined),
  );
  return next;
}

/**
 * Runs work that claims this device for an account after any identity work already under way, here or in another tab,
 * and before any that follows. Never call {@link ensureProfile} inside it: the two share one queue.
 */
export const withDeviceIdentity = exclusive;

/** The stored guest credential, whether or not it has expired. */
export const storedProfile = (store: LocalStore) => store.get<Profile>('profile');

export async function getProfile(store: LocalStore): Promise<Profile | undefined> {
  const p = await storedProfile(store);
  return p && new Date(p.expiresAt).getTime() > Date.now() ? p : undefined;
}

/**
 * Asks the server to renew this device's own credential, proving it with the device secret or the old token. Returns
 * the new credential, or undefined when the server refuses (the device is revoked, merged into an account, or the proof
 * is too old). A network failure is thrown so the caller can try again later instead of starting over.
 */
export async function renewProfile(
  store: LocalStore,
  api: ApiClient,
  deviceId: string,
): Promise<Profile | undefined> {
  const old = await storedProfile(store);
  if (!old) return undefined;
  try {
    const renewed = await api.renewDevice({
      deviceId,
      ...(old.deviceSecret ? { deviceSecret: old.deviceSecret } : {}),
      token: old.token,
    });
    const profile: Profile = {
      profileId: renewed.profileId,
      token: renewed.token,
      expiresAt: renewed.expiresAt,
      // The secret is returned only when the server first issues one; otherwise keep the one this device holds.
      ...((renewed.deviceSecret ?? old.deviceSecret)
        ? { deviceSecret: (renewed.deviceSecret ?? old.deviceSecret) as string }
        : {}),
    };
    await store.set('profile', profile);
    return profile;
  } catch (error) {
    if (error instanceof ApiError) return undefined;
    throw error;
  }
}

/**
 * Gives this device a usable guest credential: the stored one, a renewed one, or (only when the device holds no proof
 * of its old identity) a new identity. Returns undefined while offline.
 *
 * A device id is never proof of ownership, so a device whose identity cannot be proven is not re-attached to its old
 * profile: it takes a new device id and a new profile, and its local answers are queued to upload again.
 */
export function ensureProfile(
  store: LocalStore,
  api: ApiClient,
  deviceId: string,
  opts: { force?: boolean } = {},
): Promise<Profile | undefined> {
  return exclusive(store, () => ensureProfileNow(store, api, deviceId, opts));
}

async function ensureProfileNow(
  store: LocalStore,
  api: ApiClient,
  deviceId: string,
  opts: { force?: boolean },
): Promise<Profile | undefined> {
  // A signed-in device has no guest identity to create: a second one would take the device from its account.
  if (await store.get(HINT_KEY)) return undefined;
  if (!opts.force) {
    const existing = await getProfile(store);
    if (existing) return existing;
  }
  try {
    const renewed = await renewProfile(store, api, deviceId);
    if (renewed) return renewed;
    return await createGuest(store, api, deviceId);
  } catch (error) {
    if (isNetwork(error)) return undefined;
    throw error;
  }
}

async function createGuest(store: LocalStore, api: ApiClient, deviceId: string): Promise<Profile> {
  let id = deviceId;
  let created;
  try {
    created = await api.createProfile(id);
  } catch (error) {
    // 409: this device id is already registered and we hold no proof of it. Never reuse it; start a new identity.
    if (!(error instanceof ApiError && error.status === 409)) throw error;
    id = crypto.randomUUID();
    created = await api.createProfile(id);
    await store.set('deviceId', id);
  }
  const profile: Profile = {
    profileId: created.profileId,
    token: created.token,
    expiresAt: created.expiresAt,
    ...(created.deviceSecret ? { deviceSecret: created.deviceSecret } : {}),
    ...(id !== deviceId ? { deviceId: id } : {}),
  };
  await store.set('profile', profile);
  if (id !== deviceId) {
    // A new identity: answers the server never accepted move to it, in order, and are verified afresh. Answers it
    // already settled stay settled under the old identity; they are not sent again and keep their verdict.
    await store.restampUnsynced(id);
  } else {
    // The server has no record of this device at all, so nothing here was ever accepted: queue everything again.
    await store.markAllUnsynced();
  }
  return profile;
}

/**
 * The guest identity a signing-in learner brings with them, settled before the account claims the device: the stored or
 * renewed one, or a new one. Call only inside {@link withDeviceIdentity}. A network failure is thrown, so that nobody
 * signs in while the server may hold an identity for this device that the device never heard about. A refusal (a rate
 * limit, say) is not: the learner signs in, and "Link this device again" remains.
 */
export async function guestIdentityForClaim(
  store: LocalStore,
  api: ApiClient,
): Promise<Profile | undefined> {
  try {
    const profile = await ensureProfileNow(store, api, await ensureDeviceId(store), {});
    if (!profile) throw new TypeError('The guest identity could not be reached');
    return profile;
  } catch (error) {
    if (error instanceof ApiError) return undefined;
    throw error;
  }
}
