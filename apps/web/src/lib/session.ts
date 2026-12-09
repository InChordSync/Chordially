import type { ApiClient } from './api';
import { ApiError } from './api';
import type { LocalStore } from './db';

interface Profile {
  profileId: string;
  token: string;
  expiresAt: string;
}

export async function ensureDeviceId(store: LocalStore): Promise<string> {
  const existing = await store.get<string>('deviceId');
  if (existing) return existing;
  const id = crypto.randomUUID();
  await store.set('deviceId', id);
  return id;
}

export async function getProfile(store: LocalStore): Promise<Profile | undefined> {
  const p = await store.get<Profile>('profile');
  return p && new Date(p.expiresAt).getTime() > Date.now() ? p : undefined;
}

/** Creates the anonymous profile on first online use. Returns undefined while offline. */
export async function ensureProfile(
  store: LocalStore,
  api: ApiClient,
  deviceId: string,
): Promise<Profile | undefined> {
  const existing = await getProfile(store);
  if (existing) return existing;
  try {
    const created = await api.createProfile(deviceId);
    const profile = {
      profileId: created.profileId,
      token: created.token,
      expiresAt: created.expiresAt,
    };
    await store.set('profile', profile);
    // A new profile has none of this device's history: queue everything for upload again.
    await store.markAllUnsynced();
    return profile;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    return undefined;
  }
}
