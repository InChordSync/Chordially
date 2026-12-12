import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { memorySessionStore } from '../src/lib/session';
import { role } from './fake-api';
import type { FakeUser } from './fake-api';
import { createFakeApi } from './fake-api';
import { renderApp } from './render';

const editor: FakeUser = {
  email: 'edith@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles: [role('editor')],
  mfaEnrolled: true,
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake server where the browser still holds a live session cookie that /resume honours. */
async function withCookie(users = [editor]) {
  const api = createFakeApi(users);
  const login = await api.fetchFn('/v1/staff/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: editor.email, password: editor.password }),
  });
  const session = (await login.json()) as { sessionToken: string; expiresAt: string };
  return { api, session };
}

describe('resuming a staff session after a reload', () => {
  it('has no token in memory, resumes from the cookie and does not show sign-in', async () => {
    const { api, session } = await withCookie();
    const calls: string[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url === '/v1/staff/session/resume') return json(200, { ...session, mfa: 'verified' });
      return api.fetchFn(url, init);
    }) as typeof fetch;
    const store = memorySessionStore();
    renderApp('/sign-in', [editor], { api, store, fetchFn });
    // Only a person whose MFA step is still due would be sent on to it; the cookie never skips that.
    await screen.findByRole('heading', { name: /Two-step verification|Overview|Studio/ });
    expect(calls).toContain('POST /v1/staff/session/resume');
    expect(store.read()?.token).toBe(session.sessionToken);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('shows sign-in when the cookie is missing or refused', async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: string, _init?: RequestInit) => {
      calls.push(url);
      if (url === '/v1/staff/session/resume')
        return json(401, { title: 'Invalid or expired session' });
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    renderApp('/studio', [editor], { fetchFn });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText(/session ended|signed out/i)).not.toBeInTheDocument();
    expect(calls.filter((u) => u === '/v1/staff/session/resume')).toHaveLength(1);
  });

  it('reports a network failure as a problem, not as being signed out', async () => {
    const fetchFn = (async () => Promise.reject(new TypeError('offline'))) as typeof fetch;
    renderApp('/studio', [editor], { fetchFn });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('does not call resume when a token is already in memory', async () => {
    const { api, session } = await withCookie();
    const calls: string[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push(url);
      return api.fetchFn(url, init);
    }) as typeof fetch;
    const store = memorySessionStore({
      token: session.sessionToken,
      expiresAt: session.expiresAt,
    });
    renderApp('/studio', [editor], { api, store, fetchFn });
    await screen.findByRole('heading', { name: /Two-step verification|Overview/ });
    expect(calls).not.toContain('/v1/staff/session/resume');
  });
});
