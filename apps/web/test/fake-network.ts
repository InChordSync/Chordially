import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ItemKey } from '@chordially/contracts';

export const root = join(__dirname, '../../..');
const publicDir = join(root, 'apps/web/public/content');
export const keys: ItemKey[] = JSON.parse(
  readFileSync(join(root, 'build-content/keys/keys.json'), 'utf8'),
).keys;
/** Served exactly as built: the pack's hashes cover these bytes, so they must not be re-serialised. */
const raw = (name: string) => readFileSync(join(publicDir, `${name}.json`), 'utf8');
export const file = (name: string) => JSON.parse(raw(name));
export const manifest = file('manifest');

/** A fake network. `online: false` makes every request fail, as it would offline. */
export function makeFetch(state: { online: boolean; ingested: string[] }) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('/content/'))
      return new Response(raw(url.replace('/content/', '').replace('.json', '')));
    if (!state.online) throw new TypeError('offline');
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (url === '/v1/profiles')
      return ok(
        { profileId: 'p', token: 't', expiresAt: new Date(Date.now() + 1e9).toISOString() },
        201,
      );
    if (url === '/v1/pack/keys')
      return ok({ packVersion: manifest.packVersion, contentHash: manifest.contentHash, keys });
    if (url === '/v1/evidence') {
      const body = JSON.parse(init?.body as string);
      state.ingested.push(...body.records.map((r: { evidenceId: string }) => r.evidenceId));
      return ok({
        batchId: 'b',
        receivedAt: new Date().toISOString(),
        results: body.records.map((r: { evidenceId: string }) => ({
          evidenceId: r.evidenceId,
          status: 'accepted',
        })),
      });
    }
    if (url === '/v1/progress')
      return ok({ asOf: new Date().toISOString(), paramsVersion: 'x', objectives: [], counts: {} });
    return ok({}, 404);
  }) as unknown as typeof fetch;
}
