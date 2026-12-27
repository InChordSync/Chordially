import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { GOOD_CODE, role } from './fake-api';
import type { FakeUser } from './fake-api';
import { renderApp } from './render';

const person = (roles: FakeUser['roles']): FakeUser => ({
  email: 'p@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles,
  mfaEnrolled: true,
});

async function enter(u: FakeUser) {
  const view = renderApp('/sign-in', [u]);
  const ui = userEvent.setup();
  await ui.type(await screen.findByLabelText('Email'), u.email);
  await ui.type(screen.getByLabelText('Password'), u.password);
  await ui.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { name: 'Two-step verification' });
  await ui.click(
    within(screen.getByRole('group', { name: 'Verification code' })).getAllByRole(
      'textbox',
    )[0] as HTMLElement,
  );
  await ui.keyboard(GOOD_CODE);
  await ui.click(screen.getByRole('button', { name: 'Verify' }));
  // Settle before returning. Leaving /mfa is not enough: the index route lands on '/' first and HomeRedirect then
  // replaces it, which would race with the navigation the test performs next. A user with no usable role stays on
  // '/' and sees the no-access state.
  await waitFor(() => {
    const at = view.router.state.location.pathname;
    expect(at).not.toBe('/mfa');
    if (at === '/')
      expect(screen.getByRole('heading', { name: 'No staff roles yet' })).toBeVisible();
    else expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible();
  });
  return view;
}
const denied = () => screen.findByRole('heading', { name: "You don't have access to this area" });

type Case = { who: string; roles: FakeUser['roles']; allowed: string[]; refused: string[] };
const CASES: Case[] = [
  {
    who: 'author',
    roles: [role('author')],
    allowed: ['/studio', '/studio/authoring', '/studio/releases'],
    refused: ['/studio/review', '/console', '/console/staff', '/console/audit', '/console/flags'],
  },
  {
    who: 'reviewer',
    roles: [role('reviewer')],
    allowed: ['/studio', '/studio/review', '/studio/releases'],
    refused: ['/studio/authoring', '/console', '/console/audit'],
  },
  {
    who: 'editor',
    roles: [role('editor')],
    allowed: ['/studio', '/studio/authoring', '/studio/review', '/studio/releases'],
    refused: ['/console', '/console/staff'],
  },
  {
    who: 'finance',
    roles: [role('finance')],
    allowed: ['/studio/pricing'],
    refused: ['/studio/releases', '/studio/authoring', '/studio/review', '/console'],
  },
  {
    who: 'platform_admin',
    roles: [role('platform_admin', '*')],
    allowed: ['/studio', '/console', '/console/staff', '/console/audit', '/console/flags'],
    refused: ['/studio/authoring', '/studio/review'],
  },
];

describe.each(CASES)('route access for $who', ({ roles, allowed, refused }) => {
  it.each(allowed)('allows %s', async (path) => {
    const { router } = await enter(person(roles));
    await router.navigate(path);
    await waitFor(() => expect(router.state.location.pathname).toBe(path));
    expect(
      screen.queryByRole('heading', { name: "You don't have access to this area" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeInTheDocument();
  });
  it.each(refused)('refuses %s with a 403 screen, not a redirect', async (path) => {
    const { router } = await enter(person(roles));
    await router.navigate(path);
    expect(await denied()).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(path);
  });
});

describe('sidebar navigation follows the roles', () => {
  it('lists only permitted Studio links and no Console workspace for an author', async () => {
    await enter(person([role('author')]));
    const nav = await screen.findByRole('navigation', { name: 'Studio navigation' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['Overview', 'Authoring', 'Releases']);
    expect(screen.queryByRole('navigation', { name: 'Workspaces' })).not.toBeInTheDocument();
  });
  it('lets an administrator move between Studio and Console, and shows the right area navigation', async () => {
    const { router } = await enter(person([role('platform_admin', '*')]));
    const ui = userEvent.setup();
    await ui.click(
      within(await screen.findByRole('navigation', { name: 'Workspaces' })).getByRole('link', {
        name: 'Console',
      }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/console'));
    const nav = await screen.findByRole('navigation', { name: 'Console navigation' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['Overview', 'Staff and roles', 'Audit log', 'Feature flags', 'Content releases']);
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Console');
    await ui.click(within(nav).getByRole('link', { name: 'Audit log' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/console/audit'));
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(
      'Console/Audit log',
    );
  });
  it('marks the current page with aria-current', async () => {
    await enter(person([role('editor')]));
    const nav = await screen.findByRole('navigation', { name: 'Studio navigation' });
    // The shell renders before the landing redirect settles, so the current page is polled for.
    await waitFor(() =>
      expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute(
        'aria-current',
        'page',
      ),
    );
  });
  it('sends someone with no usable role to a clear no-access state', async () => {
    await enter(person([role('support')]));
    expect(await screen.findByRole('heading', { name: 'No staff roles yet' })).toBeInTheDocument();
  });
  it('shows a not-found screen for unknown paths', async () => {
    const { router } = await enter(person([role('editor')]));
    await router.navigate('/studio/nope');
    expect(
      await screen.findByRole('heading', { name: 'That page does not exist' }),
    ).toBeInTheDocument();
  });
  it('ignores an unlisted subject in the query string', async () => {
    const { router } = await enter(person([role('editor', 'mathematics')]));
    await router.navigate('/studio?subject=chemistry');
    expect(await screen.findByText(/Mathematics · where each version/)).toBeInTheDocument();
  });
});

describe('a time-limited elevation', () => {
  it('does not open Studio once its expiry has passed', async () => {
    await enter(person([role('editor', 'mathematics', '2020-01-01T00:00:00.000Z')]));
    expect(await screen.findByRole('heading', { name: 'No staff roles yet' })).toBeInTheDocument();
  });
});
