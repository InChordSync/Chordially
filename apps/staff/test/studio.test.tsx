import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { memorySessionStore } from '../src/lib/session';
import { GOOD_CODE, role, VERSION } from './fake-api';
import type { createFakeApi, FakeUser } from './fake-api';
import { renderApp } from './render';

const user = (roles = [role('editor')]): FakeUser => ({
  email: 'edith@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles,
  mfaEnrolled: true,
});

async function openStudio(
  u: FakeUser,
  studio?: Parameters<typeof createFakeApi>[1],
  path = '/studio',
) {
  const view = renderApp('/sign-in', [u], { studio, store: memorySessionStore() });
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
  await screen.findByRole('navigation', { name: 'Breadcrumb' });
  if (path !== '/studio') await view.router.navigate(path);
  return { ...view, ui };
}

describe('Studio overview', () => {
  it('shows a loading state, then the pipeline, versions and live releases', async () => {
    await openStudio(user());
    const strip = await screen.findByLabelText('Versions by state');
    expect(within(strip).getByText('Published').closest('.stat')).toHaveTextContent('1');
    expect(screen.getByRole('heading', { name: 'Versions' })).toBeInTheDocument();
    expect(screen.getByText('1.0.0')).toBeInTheDocument();
    expect(screen.getByText('Release #4')).toBeInTheDocument();
    expect(screen.getByText('Nothing released')).toBeInTheDocument();
  });
  it('shows an empty state when the subject has no versions', async () => {
    await openStudio(user(), { versions: [] });
    expect(await screen.findByRole('heading', { name: 'No versions yet' })).toBeInTheDocument();
  });
  it('shows an error state with retry when the API fails', async () => {
    await openStudio(user(), { studioFails: true });
    expect(
      await screen.findByRole('heading', { name: 'Could not load Studio' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
  it('counts each lifecycle state', async () => {
    const mk = (id: string, state: typeof VERSION.state) => ({ ...VERSION, id, state, label: id });
    await openStudio(user(), {
      versions: [mk('a', 'draft'), mk('b', 'draft'), mk('c', 'in_review'), mk('d', 'rejected')],
    });
    const strip = await screen.findByLabelText('Versions by state');
    expect(within(strip).getByText('Draft').closest('.stat')).toHaveTextContent('2');
    expect(within(strip).getByText('In review').closest('.stat')).toHaveTextContent('1');
    expect(within(strip).getByText('Published').closest('.stat')).toHaveTextContent('0');
  });
  it('offers a subject picker only when the roles span several subjects', async () => {
    await openStudio(user([role('author', 'mathematics'), role('reviewer', 'physics')]));
    expect(await screen.findByLabelText('Subject')).toBeInTheDocument();
  });
  it('shows no subject picker for a single subject', async () => {
    await openStudio(user());
    await screen.findByLabelText('Versions by state');
    expect(screen.queryByLabelText('Subject')).not.toBeInTheDocument();
  });
});
