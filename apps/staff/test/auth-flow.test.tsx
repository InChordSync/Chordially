import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { memorySessionStore } from '../src/lib/session';
import { GOOD_CODE, LOCK_CODE, role } from './fake-api';
import type { FakeUser } from './fake-api';
import { renderApp } from './render';

const editor = (over: Partial<FakeUser> = {}): FakeUser => ({
  email: 'edith@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles: [role('editor')],
  ...over,
});

async function signIn(user: FakeUser, password = user.password) {
  const ui = userEvent.setup();
  await ui.type(await screen.findByLabelText('Email'), user.email);
  await ui.type(screen.getByLabelText('Password'), password);
  await ui.click(screen.getByRole('button', { name: 'Continue' }));
  return ui;
}
const typeCode = async (ui: ReturnType<typeof userEvent.setup>, code: string) => {
  await ui.click(
    within(screen.getByRole('group', { name: 'Verification code' })).getAllByRole(
      'textbox',
    )[0] as HTMLElement,
  );
  await ui.keyboard(code);
};

describe('route protection for signed-out visitors', () => {
  it.each(['/studio', '/console', '/studio/releases', '/mfa', '/'])(
    '%s redirects to sign-in',
    async (path) => {
      const { router } = renderApp(path, [editor()]);
      expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/sign-in');
    },
  );
});

describe('sign-in', () => {
  it('refuses a wrong password with one neutral message and clears the password field', async () => {
    renderApp('/sign-in', [editor()]);
    await signIn(editor(), 'wrong');
    expect(await screen.findByRole('alert')).toHaveTextContent('email or password is incorrect');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Email')).toHaveValue('edith@chordially.test');
  });
  it('disables Continue until both fields are filled', async () => {
    renderApp('/sign-in', [editor()]);
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeDisabled();
  });
  it('shows a network failure distinctly from bad credentials', async () => {
    renderApp('/sign-in', [editor()], {
      fetchFn: (async () => Promise.reject(new TypeError('offline'))) as typeof fetch,
    });
    await signIn(editor());
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server");
  });
});

describe('MFA enrolment (first sign-in)', () => {
  it('walks password → enrol → code → Studio, storing the session only after the password step', async () => {
    const store = memorySessionStore();
    const { router } = renderApp('/studio', [editor()], { store });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    const ui = await signIn(editor());
    expect(
      await screen.findByRole('heading', { name: 'Set up two-step verification' }),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText('Setup key')).toHaveTextContent('JBSW Y3DP EHPK 3PXP');
    expect(store.read()?.token).toBeTruthy();
    await typeCode(ui, GOOD_CODE);
    await ui.click(screen.getByRole('button', { name: 'Turn on verification' }));
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/studio');
  });
  it('keeps the user on the code step after a wrong code, and says so', async () => {
    renderApp('/sign-in', [editor()]);
    const ui = await signIn(editor());
    await screen.findByLabelText('Setup key');
    await typeCode(ui, '000000');
    await ui.click(screen.getByRole('button', { name: 'Turn on verification' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("didn't work");
    expect(
      screen.getByRole('heading', { name: 'Set up two-step verification' }),
    ).toBeInTheDocument();
  });
});

describe('MFA verification (enrolled user)', () => {
  it('asks for a code, not enrolment, and lets the user in with a good one', async () => {
    const { router } = renderApp('/sign-in', [editor({ mfaEnrolled: true })]);
    const ui = await signIn(editor());
    expect(
      await screen.findByRole('heading', { name: 'Two-step verification' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Setup key')).not.toBeInTheDocument();
    const verify = screen.getByRole('button', { name: 'Verify' });
    expect(verify).toBeDisabled();
    await typeCode(ui, GOOD_CODE);
    expect(verify).toBeEnabled();
    await ui.click(verify);
    await screen.findByRole('heading', { name: 'Overview' });
    expect(router.state.location.pathname).toBe('/studio');
  });
  it('blocks protected routes until MFA passes (password-only session)', async () => {
    const { router } = renderApp('/sign-in', [editor({ mfaEnrolled: true })]);
    await signIn(editor());
    await screen.findByRole('heading', { name: 'Two-step verification' });
    await router.navigate('/studio');
    await waitFor(() => expect(router.state.location.pathname).toBe('/mfa'));
    await router.navigate('/console');
    await waitFor(() => expect(router.state.location.pathname).toBe('/mfa'));
  });
  it('tells the user when too many attempts have locked the account', async () => {
    renderApp('/sign-in', [editor({ mfaEnrolled: true })]);
    const ui = await signIn(editor());
    await screen.findByRole('heading', { name: 'Two-step verification' });
    await typeCode(ui, LOCK_CODE);
    await ui.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts');
  });
});

describe('session handling', () => {
  it('does not survive a reload: the token is memory-only, so the user signs in again', async () => {
    const user = editor({ mfaEnrolled: true });
    const first = renderApp('/sign-in', [user]);
    const ui = await signIn(user);
    await screen.findByRole('heading', { name: 'Two-step verification' });
    await typeCode(ui, GOOD_CODE);
    await ui.click(screen.getByRole('button', { name: 'Verify' }));
    await screen.findByRole('heading', { name: 'Overview' });
    first.unmount();
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
    // A fresh page load starts with an empty store.
    const { router } = renderApp('/studio', [user], { api: first.api });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/sign-in');
  });
  it('returns to sign-in with a notice when the server ends the session', async () => {
    const user = editor({ mfaEnrolled: true });
    const { api, router } = renderApp('/sign-in', [user]);
    const ui = await signIn(user);
    await screen.findByRole('heading', { name: 'Two-step verification' });
    await typeCode(ui, GOOD_CODE);
    await ui.click(screen.getByRole('button', { name: 'Verify' }));
    await screen.findByRole('heading', { name: 'Overview' });
    api.revokeAll();
    await router.navigate('/studio?subject=mathematics');
    // Releases asks the server for data; the server answers 401 and the app returns to sign-in.
    await ui.click(screen.getByRole('link', { name: 'Releases' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByText('Your session ended. Sign in again to continue.')).toBeInTheDocument();
  });
  it('signs out from the account menu and drops the stored token', async () => {
    const store = memorySessionStore();
    const user = editor({ mfaEnrolled: true });
    renderApp('/sign-in', [user], { store });
    const ui = await signIn(user);
    await screen.findByRole('heading', { name: 'Two-step verification' });
    await typeCode(ui, GOOD_CODE);
    await ui.click(screen.getByRole('button', { name: 'Verify' }));
    await screen.findByRole('heading', { name: 'Overview' });
    await ui.click(screen.getByRole('button', { name: /^Account:/ }));
    expect(screen.getByRole('menu', { name: 'Account' })).toHaveTextContent(
      'edith@chordially.test',
    );
    expect(screen.getByRole('menu')).toHaveTextContent('Editor');
    await ui.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(store.read()).toBeNull();
  });
});
