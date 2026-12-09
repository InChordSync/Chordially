import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PackIntegrityError } from '@chordially/offline-sync';
import { App } from '../src/App';
import { LocalStore, openAppDb } from '../src/lib/db';
import { loadPack } from '../src/lib/pack';
import { file, makeFetch, root, serveContent } from './fake-network';

let n = 0;
const newStore = async () => new LocalStore(await openAppDb(`harness-${(n += 1)}`));

describe('test-harness route (AC-R0-5 support)', () => {
  it('records synthetic evidence offline, keeps it queued, and syncs it once back online', async () => {
    // First visit is online so the pack and keys reach the device; then the network goes away.
    const state = { online: true, ingested: [] as string[] };
    window.location.hash = '#/harness';
    const store = await newStore();
    render(<App deps={{ store, fetchFn: makeFetch(state) }} />);
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Record 10' });
    await waitFor(async () => expect(await store.get('keys')).toBeTruthy());
    state.online = false;
    await user.click(screen.getByRole('button', { name: 'Record 10' }));
    await waitFor(() =>
      expect(screen.getByTestId('harness-counts')).toHaveTextContent('10 recorded, 10 waiting'),
    );
    expect(state.ingested).toHaveLength(0);
    expect((await store.allEvidence()).every((e) => e.mode === 'learn')).toBe(true);

    state.online = true;
    await user.click(
      within(screen.getByRole('region', { name: 'Test harness' })).getByRole('button', {
        name: 'Sync now',
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('harness-counts')).toHaveTextContent('10 recorded, 0 waiting'),
    );
    expect(new Set(state.ingested).size).toBe(10);
  });

  it('keeps the same records and never duplicates them when sync is pressed repeatedly', async () => {
    const state = { online: true, ingested: [] as string[] };
    window.location.hash = '#/harness';
    const store = await newStore();
    render(<App deps={{ store, fetchFn: makeFetch(state) }} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Record 1' }));
    await waitFor(async () => expect((await store.allEvidence()).length).toBe(1));
    await user.click(
      within(screen.getByRole('region', { name: 'Test harness' })).getByRole('button', {
        name: 'Sync now',
      }),
    );
    await user.click(
      within(screen.getByRole('region', { name: 'Test harness' })).getByRole('button', {
        name: 'Sync now',
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('harness-counts')).toHaveTextContent('1 recorded, 0 waiting'),
    );
    expect((await store.allEvidence()).length).toBe(1);
  });
});

describe('pack download verification', () => {
  const served = (over: { sequence?: number; files?: Record<string, string> } = {}) =>
    (async (input: RequestInfo | URL) =>
      serveContent(String(input), over) ??
      new Response('', { status: 404 })) as unknown as typeof fetch;
  const raw = (name: string) =>
    readFileSync(join(root, 'build-content/public', `${name}.json`), 'utf8');

  it('loads and stores a pack whose files match its manifest', async () => {
    const store = await newStore();
    const pack = await loadPack(store, served());
    expect(pack.manifest.packId).toBe(file('manifest').packId);
    expect(pack.manifest.release).toMatchObject({ sequence: 1 });
    expect(await store.get('pack')).toBeDefined();
  });
  it('refuses a tampered pack and says why when there is no earlier copy', async () => {
    const store = await newStore();
    const tampered = raw('items').replace('"easy"', '"hard"');
    await expect(loadPack(store, served({ files: { items: tampered } }))).rejects.toBeInstanceOf(
      PackIntegrityError,
    );
    expect(await store.get('pack')).toBeUndefined();
  });
  it('keeps using the last verified pack when a later download fails verification', async () => {
    const store = await newStore();
    await loadPack(store, served());
    const tampered = raw('unit').replace('Quadratic', 'Quadratik');
    const pack = await loadPack(store, served({ files: { unit: tampered } }));
    expect(JSON.stringify(pack.unit)).not.toContain('Quadratik');
  });
  it('rejects a manifest whose release sequence is lower than one already accepted, and keeps the stored pack', async () => {
    const store = await newStore();
    await loadPack(store, served({ sequence: 5 }));
    const pack = await loadPack(store, served({ sequence: 4 }));
    expect(pack.manifest.release?.sequence).toBe(5);
    expect(
      ((await store.get('pack')) as { manifest: { release: { sequence: number } } }).manifest
        .release.sequence,
    ).toBe(5);
    // An equal or higher sequence is accepted.
    expect((await loadPack(store, served({ sequence: 6 }))).manifest.release?.sequence).toBe(6);
  });
  it('asks again once when the manifest it was given names a release that has since been superseded (410)', async () => {
    const store = await newStore();
    const staleId = '0195f3a0-7b1c-7000-8000-0000000000aa';
    let manifests = 0;
    const f = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/manifest')) {
        manifests += 1;
        if (manifests === 1)
          return new Response(
            JSON.stringify({
              ...file('manifest'),
              release: { id: staleId, sequence: 1, environment: 'production' },
            }),
          );
        return serveContent(url) as Response;
      }
      if (url.includes(staleId)) return new Response('', { status: 410 });
      return serveContent(url) ?? new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const pack = await loadPack(store, f);
    expect(manifests).toBe(2);
    expect(pack.manifest.release?.id).not.toBe(staleId);
  });
  it('refuses a manifest that does not name a release', async () => {
    const store = await newStore();
    const f = (async (input: RequestInfo | URL) =>
      String(input).endsWith('/manifest')
        ? new Response(raw('manifest'))
        : new Response('', { status: 404 })) as unknown as typeof fetch;
    await expect(loadPack(store, f)).rejects.toThrow(/release/);
  });
});

describe('recovery safety: nothing on the client may discard unsynced evidence', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) =>
      statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)],
    );
  const sources = walk(join(root, 'apps/web/src')).filter((f) => /\.(ts|tsx)$/.test(f));

  it('no application code deletes the database or clears the evidence store', () => {
    for (const f of sources) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/deleteDatabase|indexedDB\.|\.clear\(\)/);
    }
  });
  it('the service worker configuration has no code path that touches IndexedDB', () => {
    const config = readFileSync(join(root, 'apps/web/vite.config.ts'), 'utf8');
    expect(config).not.toMatch(/indexedDB|deleteDatabase/);
    // The generated worker, when a build exists, must not mention IndexedDB either.
    const dist = join(root, 'apps/web/dist');
    for (const f of (() => {
      try {
        return readdirSync(dist).filter((x) => /^(sw|workbox-.*)\.js$/.test(x));
      } catch {
        return [];
      }
    })())
      expect(readFileSync(join(dist, f), 'utf8'), f).not.toMatch(/indexedDB|deleteDatabase/);
  });
});
