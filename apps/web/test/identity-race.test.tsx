import { describe, expect, it } from 'vitest';
import { ApiClient } from '../src/lib/api';
import { LocalStore, openAppDb } from '../src/lib/db';
import { ensureDeviceId, ensureProfile } from '../src/lib/session';
import { makeFetch, newAccounts } from './fake-network';
import { newState } from './helpers';

let n = 0;
const name = () => `identity-race-${(n += 1)}`;

describe('L3 device identity never forks', () => {
  it('gives every concurrent start, in one page or two tabs, the same device id', async () => {
    const db = name();
    // Two tabs are two connections to one database.
    const tabs = await Promise.all(
      Array.from({ length: 4 }, async () => new LocalStore(await openAppDb(db))),
    );
    const ids = await Promise.all(tabs.flatMap((t) => [ensureDeviceId(t), ensureDeviceId(t)]));
    expect(new Set(ids).size).toBe(1);
    expect(await tabs[0]!.get('deviceId')).toBe(ids[0]);
  });

  it('registers one guest identity for one device when callers race, and everyone gets that credential', async () => {
    const state = newState();
    state.accounts = newAccounts();
    const store = new LocalStore(await openAppDb(name()));
    const api = new ApiClient(() => undefined, makeFetch(state));
    const deviceId = await ensureDeviceId(store);
    const profiles = await Promise.all(
      Array.from({ length: 6 }, () => ensureProfile(store, api, deviceId)),
    );
    const created = state.accounts.log.filter((l) => l.url === '/v1/profiles');
    expect(created).toHaveLength(1);
    expect(new Set(profiles.map((p) => p?.token)).size).toBe(1);
    // None of them was forced onto a new identity.
    expect(profiles.every((p) => p?.deviceId === undefined)).toBe(true);
    expect(await store.get('deviceId')).toBe(deviceId);
  });
});
