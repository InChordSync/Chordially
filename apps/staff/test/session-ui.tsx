import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GOOD_CODE } from './fake-api';
import type { FakeUser } from './fake-api';
import { renderApp } from './render';

type Opts = Parameters<typeof renderApp>[2];

/** Signs in through the real forms (password, then the code) and lands on `path` inside the app. */
export async function signInThen(user: FakeUser, path: string, opts: Opts = {}) {
  const view = renderApp('/sign-in', [user], opts);
  const ui = userEvent.setup();
  await ui.type(await screen.findByLabelText('Email'), user.email);
  await ui.type(screen.getByLabelText('Password'), user.password);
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
  await view.router.navigate(path);
  return { ...view, ui };
}
