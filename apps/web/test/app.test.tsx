import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { LocalStore, openAppDb } from '../src/lib/db';
import { makeFetch } from './fake-network';

let n = 0;
async function mount(state: { online: boolean; ingested: string[] }, hash = '#/') {
  window.location.hash = hash;
  const store = new LocalStore(await openAppDb(`app-${(n += 1)}`));
  render(<App deps={{ store, fetchFn: makeFetch(state) }} />);
  return store;
}

describe('app (offline-first flow)', () => {
  it('shows the objectives and the draft-content notice', async () => {
    await mount({ online: true, ingested: [] }, '#/learn/u/mathematics.quadratic-equations');
    expect(await screen.findByRole('heading', { name: 'Quadratic Equations' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /^Practise QE\d$/ })).toHaveLength(7);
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
    await screen.findByRole('heading', { level: 1 });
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
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    const steps = screen.getByRole('navigation', { name: 'Lesson steps' });
    expect(within(steps).getByRole('link', { name: /Worked example WE1\.1/ })).toBeInTheDocument();
    await userEvent
      .setup()
      .click(within(steps).getByRole('link', { name: 'Check your understanding' }));
    expect(await screen.findByText(/do not count towards Mastered/)).toBeInTheDocument();
  });
});
