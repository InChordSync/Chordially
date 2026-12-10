import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createFakeApi, GOOD_CODE, role } from './fake-api';
import type { FakeUser } from './fake-api';
import { renderApp } from './render';

const admin: FakeUser = {
  email: 'admin@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles: [role('platform_admin', '*')],
  mfaEnrolled: true,
};

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/** The Console endpoints as the server answers them; everything else goes to the shared fake. */
function consoleServer(over: { refuse?: { status: number; title: string } } = {}) {
  const base = createFakeApi([admin]);
  const posted: { url: string; body: Record<string, unknown> }[] = [];
  const audits: string[] = [];
  let flags = [
    {
      key: 'pilot',
      enabled: false,
      description: 'Pilot features',
      updatedAt: '2026-12-01T10:00:00.000Z',
      updatedBy: null,
    },
  ];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (!url.startsWith('/v1/console/')) return base.fetchFn(input, init);
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (init.method === 'POST') {
      posted.push({ url, body });
      if (over.refuse)
        return json(over.refuse.status, {
          type: 'about:blank',
          title: over.refuse.title,
          status: over.refuse.status,
        });
    }
    if (url === '/v1/console/overview')
      return json(200, {
        generatedAt: '2026-12-10T10:00:00.000Z',
        health: {
          api: 'ok',
          database: 'ok',
          store: 'prisma',
          environment: 'production',
          contentEnvironment: 'production',
          uptimeSeconds: 7200,
          node: 'v22.0.0',
        },
        metrics: {
          requests: 120,
          clientErrors: 3,
          serverErrors: 0,
          meanLatencyMs: 12,
          under250ms: 0.99,
        },
        content: {
          subjectId: 'mathematics',
          unitId: 'mathematics.quadratic-equations',
          staging: {
            releaseId: 'r3',
            sequence: 3,
            restoresReleaseId: 'r1',
            withdrawn: false,
            updatedAt: null,
          },
          production: {
            releaseId: 'r2',
            sequence: 2,
            restoresReleaseId: null,
            withdrawn: false,
            updatedAt: null,
          },
          releases: 3,
          withdrawn: 1,
          rollbacks: 1,
        },
        staff: { total: 4, disabled: 1, withoutMfa: 1, expiringAssignments: 0 },
        flags: { total: 1, enabled: 0 },
        events: [
          {
            id: 9,
            at: '2026-12-10T09:00:00.000Z',
            actorType: 'staff',
            actorId: 'a1',
            action: 'flag.set',
            targetType: 'flag',
            targetId: 'pilot',
            reason: 'pause the pilot',
            metadata: {},
          },
        ],
      });
    if (url === '/v1/console/staff')
      return json(200, {
        staff: [
          { id: 'u1', email: admin.email, mfaEnrolled: true, disabled: false, assignments: [] },
          {
            id: 's2',
            email: 'author@chordially.test',
            mfaEnrolled: false,
            disabled: false,
            assignments: [
              {
                id: 'as1',
                role: 'author',
                subjectId: 'mathematics',
                expiresAt: null,
                reason: 'x',
                createdAt: '2026-12-01T10:00:00.000Z',
              },
            ],
          },
        ],
      });
    if (url.startsWith('/v1/console/audit?')) {
      audits.push(url);
      return json(200, {
        events: [
          {
            id: 1,
            at: '2026-12-10T09:00:00.000Z',
            actorType: 'staff',
            actorId: 'a1',
            action: 'staff.created',
            targetType: 'staff',
            targetId: 's2',
            reason: 'onboarding',
            metadata: { email: 'a***@chordially.test' },
          },
        ],
        nextBeforeId: null,
      });
    }
    if (url === '/v1/console/flags') return json(200, { flags });
    if (url.startsWith('/v1/console/flags/')) {
      flags = flags.map((f) => ({ ...f, enabled: body['enabled'] as boolean }));
      return json(200, flags[0]);
    }
    if (url.endsWith('/revoke') || url.endsWith('/disable')) return json(204, null);
    return json(404, { title: 'Not Found', status: 404 });
  }) as typeof fetch;
  return { fetchFn, posted, audits, base };
}

async function enterConsole(path: string, server = consoleServer()) {
  const view = renderApp('/sign-in', [admin], { api: server.base, fetchFn: server.fetchFn });
  const ui = userEvent.setup();
  await ui.type(await screen.findByLabelText('Email'), admin.email);
  await ui.type(screen.getByLabelText('Password'), admin.password);
  await ui.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { name: 'Two-step verification' });
  await ui.click(
    within(screen.getByRole('group', { name: 'Verification code' })).getAllByRole(
      'textbox',
    )[0] as HTMLElement,
  );
  await ui.keyboard(GOOD_CODE);
  await ui.click(screen.getByRole('button', { name: 'Verify' }));
  await waitFor(() => expect(view.router.state.location.pathname).not.toBe('/mfa'));
  await waitFor(() => expect(view.router.state.location.pathname).not.toBe('/'));
  await view.router.navigate(path);
  return { ...view, ui, server };
}

describe('Console overview', () => {
  it('shows health, release status with rollbacks, access and recent events', async () => {
    await enterConsole('/console');
    expect(await screen.findByText('Reachable')).toBeInTheDocument();
    expect(screen.getByText('Release #2')).toBeInTheDocument();
    expect(screen.getByText('Release #3 (a rollback)')).toBeInTheDocument();
    expect(screen.getByText(/1 active accounts have not enrolled MFA/)).toBeInTheDocument();
    expect(screen.getByText('flag.set')).toBeInTheDocument();
    expect(screen.getByText('“pause the pilot”')).toBeInTheDocument();
  });
});

describe('Staff and roles', () => {
  it('offers no role or disable controls on your own account, and revokes another person’s role with a reason', async () => {
    const { ui, server } = await enterConsole('/console/staff');
    const mine = (await screen.findByText(/\(you\)/)).closest('tr') as HTMLElement;
    expect(within(mine).queryByRole('button')).toBeNull();
    await ui.click(
      screen.getByRole('button', {
        name: 'Revoke Author · Mathematics from author@chordially.test',
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Revoke role' });
    const confirm = within(dialog).getByRole('button', { name: 'Revoke role' });
    expect(confirm).toBeDisabled();
    await ui.type(within(dialog).getByLabelText('Reason'), 'moved to support');
    await ui.click(confirm);
    expect(await screen.findByText(/Revoked Author · Mathematics/)).toBeInTheDocument();
    expect(server.posted).toEqual([
      { url: '/v1/console/assignments/as1/revoke', body: { reason: 'moved to support' } },
    ]);
  });

  it('explains a refusal from the server in plain words and keeps the dialog open', async () => {
    const server = consoleServer({ refuse: { status: 409, title: 'last_global_admin' } });
    const { ui } = await enterConsole('/console/staff', server);
    await ui.click(await screen.findByRole('button', { name: 'Disable author@chordially.test' }));
    const dialog = screen.getByRole('dialog', { name: 'Disable account' });
    await ui.type(within(dialog).getByLabelText('Reason'), 'left the team');
    await ui.click(within(dialog).getByRole('button', { name: 'Disable account' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /no administrator with MFA for the whole platform/,
    );
  });
});

describe('Audit log', () => {
  it('searches with the chosen filters and shows masked entries', async () => {
    const { ui, server } = await enterConsole('/console/audit');
    await ui.type(await screen.findByLabelText('Action'), 'staff.created');
    await ui.type(screen.getByLabelText('Subject'), 'mathematics');
    await ui.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('staff.created')).toBeInTheDocument();
    expect(screen.getByText(/a\*\*\*@chordially\.test/)).toBeInTheDocument();
    expect(server.audits[0]).toContain('action=staff.created');
    expect(server.audits[0]).toContain('subjectId=mathematics');
    // Read-only: nothing on the page edits or deletes an entry.
    expect(screen.queryByRole('button', { name: /delete|edit/i })).toBeNull();
  });
});

describe('Feature flags', () => {
  it('turns a flag on only after a reason, and shows the saved state', async () => {
    const { ui, server } = await enterConsole('/console/flags');
    await ui.click(await screen.findByRole('button', { name: 'Turn on pilot' }));
    const dialog = screen.getByRole('dialog', { name: 'Turn on pilot' });
    await ui.type(within(dialog).getByLabelText('Reason'), 'start pilot');
    await ui.click(within(dialog).getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByRole('button', { name: 'Turn off pilot' })).toBeInTheDocument();
    expect(server.posted[0]).toEqual({
      url: '/v1/console/flags/pilot',
      body: { enabled: true, reason: 'start pilot' },
    });
  });
});
