import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ItemKey } from '@chordially/contracts';
import { App } from '../src/App';
import { LocalStore, openAppDb } from '../src/lib/db';

const root = join(__dirname, '../../..');
const publicDir = join(root, 'apps/web/public/content');
const keys: ItemKey[] = JSON.parse(
  readFileSync(join(root, 'build-content/keys/keys.json'), 'utf8'),
).keys;
const file = (name: string) => JSON.parse(readFileSync(join(publicDir, `${name}.json`), 'utf8'));
const manifest = file('manifest');

/** A fake network. `online: false` makes every request fail, as it would offline. */
function makeFetch(state: { online: boolean; ingested: string[] }) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('/content/'))
      return new Response(JSON.stringify(file(url.replace('/content/', '').replace('.json', ''))));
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

let n = 0;
async function mount(state: { online: boolean; ingested: string[] }, hash = '#/') {
  window.location.hash = hash;
  const store = new LocalStore(await openAppDb(`app-${(n += 1)}`));
  render(<App deps={{ store, fetchFn: makeFetch(state) }} />);
  return store;
}

describe('app (offline-first flow)', () => {
  it('shows the objectives and the draft-content notice', async () => {
    await mount({ online: true, ingested: [] });
    expect(await screen.findByText('Mathematics: Quadratic Equations')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Practise' })).toHaveLength(7);
    expect(screen.getByText(/Draft content/)).toBeInTheDocument();
  });

  it('marks a Practise answer on the device, then syncs it', async () => {
    const state = { online: true, ingested: [] as string[] };
    const store = await mount(state, '#/practise/QE2');
    const user = userEvent.setup();
    const radios = await screen.findAllByRole('radio').catch(() => []);
    if (radios.length > 0) await user.click(radios[0]!);
    else await user.type(await screen.findByRole('textbox'), '2');
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    await waitFor(async () => expect((await store.allEvidence()).length).toBe(1));
    await waitFor(() => expect(state.ingested).toHaveLength(1));
    expect((await store.allEvidence())[0]).toMatchObject({ mode: 'practise', assisted: false });
    expect(await screen.findByRole('status')).toBeInTheDocument();
  });

  it('works offline: answers are marked and queued, and uploaded once back online', async () => {
    const state = { online: true, ingested: [] as string[] };
    // Prime the device while online (pack and keys cached), then go offline.
    const first = await mount(state, '#/');
    await screen.findByText('Mathematics: Quadratic Equations');
    await waitFor(async () => expect(await first.get('keys')).toBeTruthy());
    state.online = false;
    window.location.hash = '#/practise/QE2';
    const user = userEvent.setup();
    const radios = await screen.findAllByRole('radio').catch(() => []);
    if (radios.length > 0) await user.click(radios[0]!);
    else await user.type(await screen.findByRole('textbox'), '2');
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    await waitFor(async () => expect((await first.allEvidence()).length).toBe(1));
    expect(state.ingested).toHaveLength(0);
    expect(await first.unsynced(10)).toHaveLength(1);
    state.online = true;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => expect(state.ingested).toHaveLength(1));
  });

  it('hint use is recorded as assisted', async () => {
    const state = { online: true, ingested: [] as string[] };
    const store = await mount(state, '#/practise/QE1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'I need a hint' }));
    const radios = screen.queryAllByRole('radio');
    if (radios.length > 0) await user.click(radios[0]!);
    else await user.type(screen.getByRole('textbox'), '1');
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    await waitFor(async () => expect((await store.allEvidence())[0]?.assisted).toBe(true));
  });

  it('runs an exam with no feedback until the end, then shows results', async () => {
    const state = { online: true, ingested: [] as string[] };
    await mount(state, '#/exam');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    expect(screen.getByRole('timer')).toBeInTheDocument();
    expect(screen.queryByText(/Correct\./)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finish and mark' }));
    const heading = await screen.findByRole('heading', { name: 'Results' });
    expect(within(heading.parentElement as HTMLElement).getByText(/of 8/)).toBeInTheDocument();
  });

  it('shows a lesson with worked examples and the check items', async () => {
    await mount({ online: true, ingested: [] }, '#/learn/QE1');
    expect(await screen.findByRole('heading', { name: /What is a quadratic/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Worked examples' })).toBeInTheDocument();
    expect(screen.getByText(/do not count towards Mastered/)).toBeInTheDocument();
  });
});
