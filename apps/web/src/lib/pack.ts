import { PackItems, PackManifest, PackUnit } from '@chordially/contracts';
import type { ItemKey, PackItem } from '@chordially/contracts';
import type { ApiClient } from './api';
import type { LocalStore } from './db';

export interface LoadedPack {
  manifest: PackManifest;
  unit: PackUnit;
  items: Map<string, PackItem>;
}

/** Loads the content pack, preferring the network and falling back to the on-device copy when offline. */
export async function loadPack(
  store: LocalStore,
  fetchFn: typeof fetch = (...a) => fetch(...a),
): Promise<LoadedPack> {
  try {
    const get = async (name: string) => {
      const res = await fetchFn(`/content/${name}.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`pack ${name}: ${res.status}`);
      return res.json();
    };
    const [manifest, unit, items] = await Promise.all([get('manifest'), get('unit'), get('items')]);
    const raw = { manifest, unit, items };
    const loaded = parsePack(raw);
    await store.set('pack', raw);
    return loaded;
  } catch (error) {
    const cached = await store.get<unknown>('pack');
    if (!cached) throw error;
    return parsePack(cached);
  }
}

function parsePack(raw: unknown): LoadedPack {
  const r = raw as { manifest: unknown; unit: unknown; items: unknown };
  return {
    manifest: PackManifest.parse(r.manifest),
    unit: PackUnit.parse(r.unit),
    items: new Map(PackItems.parse(r.items).items.map((i) => [i.id, i])),
  };
}

/** Answer keys for on-device marking. Cached per content hash; refreshed when online and the pack changed. */
export async function loadKeys(
  store: LocalStore,
  api: ApiClient,
  pack: LoadedPack,
): Promise<Map<string, ItemKey> | null> {
  const cached = await store.get<{ contentHash: string; keys: ItemKey[] }>('keys');
  if (cached && cached.contentHash === pack.manifest.contentHash)
    return new Map(cached.keys.map((k) => [k.itemId, k]));
  try {
    const fresh = await api.keys();
    await store.set('keys', { contentHash: fresh.contentHash, keys: fresh.keys });
    return new Map(fresh.keys.map((k) => [k.itemId, k]));
  } catch {
    return cached ? new Map(cached.keys.map((k) => [k.itemId, k])) : null;
  }
}
