import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ItemKey } from '@chordially/contracts';

export const root = join(__dirname, '../../..');
const publicDir = join(root, 'build-content/public');
export const keys: ItemKey[] = JSON.parse(
  readFileSync(join(root, 'build-content/keys/keys.json'), 'utf8'),
).keys;
/** Served exactly as built: the pack's hashes cover these bytes, so they must not be re-serialised. */
const raw = (name: string) => readFileSync(join(publicDir, `${name}.json`), 'utf8');
export const file = (name: string) => JSON.parse(raw(name));
export const RELEASE_ID = '0195f3a0-7b1c-7000-8000-0000000000b1';
const built = file('manifest');
/** As the API serves it: the built manifest plus the release it belongs to. */
export const releaseManifest = (sequence = 1) => ({
  ...built,
  release: { id: RELEASE_ID, sequence, environment: 'production' },
});
export const manifest = releaseManifest();
export const UNIT_ROOT = '/v1/content/mathematics/mathematics.quadratic-equations';
/** The three content requests, as the API answers them. Pass a sequence or file overrides to change what is served. */
export function serveContent(
  url: string,
  over: { sequence?: number; files?: Record<string, string> } = {},
): Response | undefined {
  if (url === `${UNIT_ROOT}/manifest`)
    return new Response(JSON.stringify(releaseManifest(over.sequence)));
  const m = url.match(
    new RegExp(`^${UNIT_ROOT}/releases/${RELEASE_ID}/files/(unit|items)\\.json$`),
  );
  if (m) return new Response(over.files?.[m[1] as string] ?? raw(m[1] as string));
  return undefined;
}

/** A fake network. `online: false` makes every request fail, as it would offline. */
export interface FakeState {
  online: boolean;
  ingested: string[];
  /** Every record body the app sent, as the server saw it. */
  bodies?: Record<string, unknown>[];
  /** What the server decides about a record: its own marking, trust and eligibility. */
  verdict?: (record: Record<string, unknown>) => Record<string, unknown>;
  /** A record id the server has already seen: it answers 'duplicate'. */
  seen?: Set<string>;
  /** The content hash the keys endpoint reports, when the server's keys are for other content than the pack. */
  keysHash?: string;
  /** Makes only the keys request fail, as it would on a flaky connection. */
  failKeys?: boolean;
  /** Objectives the server reports progress for. */
  progress?: Record<string, unknown>[];
}
export function makeFetch(state: FakeState) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!state.online) throw new TypeError('offline');
    const content = serveContent(url);
    if (content) return content;
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (url === '/v1/profiles')
      return ok(
        { profileId: 'p', token: 't', expiresAt: new Date(Date.now() + 1e9).toISOString() },
        201,
      );
    if (url === '/v1/pack/keys') {
      if (state.failKeys) return ok({}, 503);
      return ok({
        packVersion: manifest.packVersion,
        contentHash: state.keysHash ?? manifest.contentHash,
        keys,
      });
    }
    if (url === '/v1/evidence') {
      const body = JSON.parse(init?.body as string);
      state.ingested.push(...body.records.map((r: { evidenceId: string }) => r.evidenceId));
      state.bodies?.push(...body.records);
      state.seen ??= new Set();
      return ok({
        batchId: 'b',
        receivedAt: new Date().toISOString(),
        results: body.records.map((r: { evidenceId: string }) => {
          const duplicate = state.seen?.has(r.evidenceId);
          state.seen?.add(r.evidenceId);
          return {
            evidenceId: r.evidenceId,
            status: duplicate ? 'duplicate' : 'accepted',
            ...(state.verdict?.(r as Record<string, unknown>) ?? {}),
          };
        }),
      });
    }
    if (url === '/v1/progress') {
      const objectives = state.progress ?? [];
      const counts: Record<string, number> = {};
      for (const o of objectives as { state: string }[])
        counts[o.state] = (counts[o.state] ?? 0) + 1;
      return ok({ asOf: new Date().toISOString(), paramsVersion: 'x', objectives, counts });
    }
    return ok({}, 404);
  }) as unknown as typeof fetch;
}
