import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PackIntegrityError } from '@chordially/offline-sync';
import { App } from '../src/App';
import { LocalStore, openAppDb } from '../src/lib/db';
import { loadPack } from '../src/lib/pack';
import { file, makeFetch, root } from './fake-network';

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
  const served = (override: Record<string, string> = {}) =>
    (async (input: RequestInfo | URL) => {
      const name = String(input).replace('/content/', '').replace('.json', '');
      return new Response(
        override[name] ??
          readFileSync(join(root, 'apps/web/public/content', `${name}.json`), 'utf8'),
      );
    }) as unknown as typeof fetch;

  it('loads and stores a pack whose files match its manifest', async () => {
    const store = await newStore();
    const pack = await loadPack(store, served());
    expect(pack.manifest.packId).toBe(file('manifest').packId);
    expect(await store.get('pack')).toBeDefined();
  });
  it('refuses a tampered pack and says why when there is no earlier copy', async () => {
    const store = await newStore();
    const tampered = readFileSync(join(root, 'apps/web/public/content/items.json'), 'utf8').replace(
      '"easy"',
      '"hard"',
    );
    await expect(loadPack(store, served({ items: tampered }))).rejects.toBeInstanceOf(
      PackIntegrityError,
    );
    expect(await store.get('pack')).toBeUndefined();
  });
  it('keeps using the last verified pack when a later download fails verification', async () => {
    const store = await newStore();
    await loadPack(store, served());
    const tampered = readFileSync(join(root, 'apps/web/public/content/unit.json'), 'utf8').replace(
      'Quadratic',
      'Quadratik',
    );
    const pack = await loadPack(store, served({ unit: tampered }));
    expect(JSON.stringify(pack.unit)).not.toContain('Quadratik');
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
