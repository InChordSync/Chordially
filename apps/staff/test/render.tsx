import { render } from '@testing-library/react';
import { App } from '../src/App';
import { createTestRouter } from '../src/router';
import { memorySessionStore } from '../src/lib/session';
import type { SessionStore } from '../src/lib/session';
import { createFakeApi } from './fake-api';
import type { FakeUser } from './fake-api';

export function renderApp(
  path: string,
  users: FakeUser[],
  opts: {
    store?: SessionStore;
    studio?: Parameters<typeof createFakeApi>[1];
    api?: ReturnType<typeof createFakeApi>;
    fetchFn?: typeof fetch;
  } = {},
) {
  const api = opts.api ?? createFakeApi(users, opts.studio);
  const store = opts.store ?? memorySessionStore();
  const router = createTestRouter(path);
  const { unmount } = render(
    <App router={router} store={store} fetchFn={opts.fetchFn ?? api.fetchFn} />,
  );
  return { api, store, router, unmount };
}
