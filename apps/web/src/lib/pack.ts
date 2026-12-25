import { PackItems, PackManifest, PackUnit } from '@chordially/contracts';
import { verifyPackFiles } from '@chordially/offline-sync';
import type { ItemKey, PackItem } from '@chordially/contracts';
import type { ApiClient } from './api';
import type { LocalStore } from './db';
import { ACTIVE_UNIT, packKeyFor } from './subjects';
import type { SubjectEntry } from './subjects';

export interface LoadedPack {
  manifest: PackManifest;
  unit: PackUnit;
  items: Map<string, PackItem>;
  /**
   * Downloaded under a purchase, so only an account that owns the subject may open the copy. A copy downloaded while
   * the subject was free is not restricted, and stays usable on this device if the subject later becomes paid.
   */
  restricted: boolean;
}

export { ACTIVE_UNIT };

/** A manifest whose release sequence is lower than one this device already accepted (SAD 16.13). */
export class PackRollbackError extends Error {
  constructor(
    readonly offered: number,
    readonly accepted: number,
  ) {
    super(`Release sequence ${offered} is lower than the accepted ${accepted}`);
  }
}

const sequenceOf = (raw: unknown): number =>
  PackManifest.safeParse((raw as { manifest?: unknown } | undefined)?.manifest).data?.release
    ?.sequence ?? 0;

/**
 * Loads the content pack of the release the server says is live, preferring the network and falling back to the
 * on-device copy when offline or when the download is refused. Files are named by release, so a response can only be
 * the live release's, and a lower release sequence than the stored one is never accepted.
 */
export async function loadPack(
  store: LocalStore,
  fetchFn: typeof fetch = (...a) => fetch(...a),
  entry: SubjectEntry = ACTIVE_UNIT,
): Promise<LoadedPack> {
  const storeKey = packKeyFor(entry);
  try {
    const root = `/v1/content/${entry.subjectId}/${entry.unitId}`;
    class Gone extends Error {}
    let restricted = false;
    const get = async (path: string) => {
      const res = await fetchFn(`${root}/${path}`, { cache: 'no-cache' });
      if (res.status === 410) throw new Gone(`pack ${path}: superseded`);
      if (!res.ok) throw new Error(`pack ${path}: ${res.status}`);
      // The server marks replies that needed a purchase as private.
      if (res.headers?.get('cache-control')?.includes('private')) restricted = true;
      // Read as text so the hash is taken over exactly the bytes that were served.
      return res.text();
    };
    const fetchRelease = async () => {
      const manifest = PackManifest.parse(JSON.parse(await get('manifest')));
      if (!manifest.release) throw new Error('pack manifest does not name a release');
      const accepted = sequenceOf(await store.get(storeKey));
      if (manifest.release.sequence < accepted)
        throw new PackRollbackError(manifest.release.sequence, accepted);
      const base = `releases/${manifest.release.id}/files`;
      const [unitText, itemsText] = await Promise.all([
        get(`${base}/unit.json`),
        get(`${base}/items.json`),
      ]);
      return { manifest, unitText, itemsText };
    };
    // A manifest can be up to a minute old; if its release was superseded meanwhile (410), ask again once.
    const { manifest, unitText, itemsText } = await fetchRelease().catch((e: unknown) =>
      e instanceof Gone ? fetchRelease() : Promise.reject(e),
    );
    // A pack that fails verification is never stored or used; the last verified copy stays in place.
    await verifyPackFiles(manifest, { 'unit.json': unitText, 'items.json': itemsText });
    const raw = {
      manifest,
      unit: JSON.parse(unitText),
      items: JSON.parse(itemsText),
      ...(restricted ? { restricted } : {}),
    };
    const loaded = parsePack(raw);
    await store.set(storeKey, raw);
    return loaded;
  } catch (error) {
    const cached = await store.get<unknown>(storeKey);
    if (!cached) throw error;
    return parsePack(cached);
  }
}

function parsePack(raw: unknown): LoadedPack {
  const r = raw as { manifest: unknown; unit: unknown; items: unknown; restricted?: boolean };
  return {
    manifest: PackManifest.parse(r.manifest),
    unit: PackUnit.parse(r.unit),
    items: new Map(PackItems.parse(r.items).items.map((i) => [i.id, i])),
    restricted: r.restricted === true,
  };
}

export interface LoadedKeys {
  keys: Map<string, ItemKey> | null;
  /** Keys exist on this device or were offered, but for different content than the pack in use. They are not used. */
  stale: boolean;
}

/**
 * Answer keys for on-device marking, for exactly the content of `pack`, asked for by the pack's own unit. Keys are only ever used with the pack whose
 * content hash they carry: a cached copy for other content, or a download that is not for this pack, is refused and
 * reported as stale so the learner is told to reconnect, rather than marking new questions against old answers.
 */
export async function loadKeys(
  store: LocalStore,
  api: ApiClient,
  pack: LoadedPack,
): Promise<LoadedKeys> {
  const wanted = pack.manifest.contentHash;
  // Keys belong to one unit. The unit this build was made for keeps the storage key earlier versions used.
  const unit = { subjectId: pack.manifest.subjectId, unitId: pack.manifest.unitId };
  const storeKey = unit.unitId === ACTIVE_UNIT.unitId ? 'keys' : `keys:${unit.unitId}`;
  const cached = await store.get<{ contentHash: string; keys: ItemKey[] }>(storeKey);
  const found = (keys: ItemKey[]): LoadedKeys => ({
    keys: new Map(keys.map((k) => [k.itemId, k])),
    stale: false,
  });
  if (cached && cached.contentHash === wanted) return found(cached.keys);
  try {
    const fresh = await api.keys(unit);
    // The server may have moved on since the pack was loaded; keys for other content are never stored or used.
    if (fresh.contentHash !== wanted) return { keys: null, stale: true };
    await store.set(storeKey, { contentHash: fresh.contentHash, keys: fresh.keys });
    return found(fresh.keys);
  } catch {
    return { keys: null, stale: !!cached };
  }
}
