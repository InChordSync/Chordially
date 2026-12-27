import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { LocalStore, openAppDb } from '../src/lib/db';
import { makeFetch } from './fake-network';
import { newState } from './helpers';

describe('leaving the app while a sync is still running', () => {
  it.each(['/v1/progress', '/v1/lessons/completions'])(
    'touches nothing once unmounted, even if %s answers after the page is gone',
    async (path) => {
      const inner = makeFetch(newState());
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      let waiting = false;
      const fetchFn: typeof fetch = async (input, init) => {
        if (String(input).includes(path)) {
          waiting = true;
          await held;
        }
        return inner(input, init);
      };
      const store = new LocalStore(await openAppDb(`teardown-${path}-${Date.now()}`));
      window.location.hash = '#/';
      render(<App deps={{ store, fetchFn }} />);
      await waitFor(() => expect(waiting).toBe(true));
      expect(screen.queryByText(/Loading your lessons/)).not.toBeInTheDocument();
      const reads = vi.spyOn(store, 'allEvidence');
      cleanup();
      // What the test environment does when a file ends: React can no longer schedule an update.
      const page = window;
      vi.stubGlobal('window', undefined);
      try {
        release();
        await new Promise((r) => setTimeout(r, 100));
      } finally {
        vi.stubGlobal('window', page);
        vi.unstubAllGlobals();
      }
      expect(reads).not.toHaveBeenCalled();
    },
  );
});
