import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createFakeApi, GOOD_CODE, role } from './fake-api';
import type { FakeUser } from './fake-api';
import { priceProblem } from '../src/routes/Pricing';
import { renderApp } from './render';

const finance: FakeUser = {
  email: 'f@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles: [role('finance')],
  mfaEnrolled: true,
};

async function open(saved: unknown[]) {
  const api = createFakeApi([finance]);
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/v1/studio/pricing'))
      return reply(200, {
        subjects: [
          {
            subjectId: 'mathematics',
            name: 'Mathematics',
            units: [{ unitId: 'mathematics.quadratic-equations', title: 'Quadratic equations' }],
            accessMode: 'free',
            priceUsdc: null,
            updatedAt: null,
            canManage: true,
          },
        ],
      });
    if (url.endsWith('/v1/studio/subjects/mathematics/pricing')) {
      const body = JSON.parse(String(init?.body)) as { accessMode: string; priceUsdc?: string };
      saved.push(body);
      return reply(200, {
        subjectId: 'mathematics',
        accessMode: body.accessMode,
        priceUsdc: body.priceUsdc ?? null,
      });
    }
    return api.fetchFn(input, init);
  };
  renderApp('/sign-in', [finance], { api, fetchFn });
  const ui = userEvent.setup();
  await ui.type(await screen.findByLabelText('Email'), finance.email);
  await ui.type(screen.getByLabelText('Password'), finance.password);
  await ui.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { name: 'Two-step verification' });
  await ui.click(
    within(screen.getByRole('group', { name: 'Verification code' })).getAllByRole(
      'textbox',
    )[0] as HTMLElement,
  );
  await ui.keyboard(GOOD_CODE);
  await ui.click(screen.getByRole('button', { name: 'Verify' }));
  return ui;
}

describe('subject access and pricing', () => {
  it('takes finance staff to pricing, checks the price inline and saves it', async () => {
    const saved: unknown[] = [];
    const ui = await open(saved);
    expect(
      await screen.findByRole('heading', { name: 'Subject access & pricing' }),
    ).toBeInTheDocument();
    const card = await screen.findByRole('region', { name: 'Mathematics' });
    expect(within(card).getByText(/1 released unit: Quadratic equations/)).toBeInTheDocument();
    expect(screen.getByText(/future units added to it/)).toBeInTheDocument();

    await ui.click(within(card).getByRole('radio', { name: 'Paid' }));
    await ui.click(within(card).getByRole('button', { name: 'Save' }));
    expect(within(card).getByText('Enter a price in USDC.')).toBeInTheDocument();
    expect(saved).toEqual([]);

    await ui.type(within(card).getByLabelText(/Price \(USDC\)/), '2.50');
    await ui.type(within(card).getByLabelText(/Reason for the change/), 'Launch price');
    await ui.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(card).getByRole('status')).toHaveTextContent('Saved. Mathematics costs 2.50'),
    );
    expect(saved).toEqual([{ accessMode: 'paid', priceUsdc: '2.50', reason: 'Launch price' }]);
  });

  it('refuses prices that are not exact, positive and bounded', () => {
    for (const bad of ['', '0', '-1', '1e3', '1.00000001', '10001', 'ten'])
      expect(priceProblem(bad), bad).not.toBeNull();
    expect(priceProblem('2.5')).toBeNull();
  });
});
