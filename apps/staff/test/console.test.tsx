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
function consoleServer(
  over: { refuse?: { status: number; title: string }; mfaWaived?: boolean; flagOn?: string } = {},
) {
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
    ...(over.flagOn
      ? [
          {
            key: over.flagOn,
            enabled: true,
            description: '',
            updatedAt: '2026-12-01T10:00:00.000Z',
            updatedBy: null,
          },
        ]
      : []),
  ];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (over.mfaWaived && url === '/v1/staff/me') {
      const res = await base.fetchFn(input, init);
      const me = (await res.json()) as Record<string, unknown>;
      return json(200, { ...me, mfaVerified: true, mfaWaived: true });
    }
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
      const key = url.slice('/v1/console/flags/'.length);
      const saved = {
        key,
        enabled: body['enabled'] as boolean,
        description: (body['description'] as string | undefined) ?? '',
        updatedAt: '2026-12-10T10:00:00.000Z',
        updatedBy: null,
      };
      flags = flags.some((f) => f.key === key)
        ? flags.map((f) => (f.key === key ? { ...f, ...saved } : f))
        : [...flags, saved];
      return json(200, saved);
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

describe('Staff two-step verification switch', () => {
  it('says verification is required, and switches it off only after a reason', async () => {
    const { ui, server } = await enterConsole('/console/flags');
    expect(await screen.findByText(/Required: every staff member must enter a code/)).toBeVisible();
    await ui.click(screen.getByRole('button', { name: 'Switch two-step verification off' }));
    const dialog = screen.getByRole('dialog', { name: 'Switch two-step verification off' });
    expect(within(dialog).getByRole('button', { name: 'Switch it off' })).toBeDisabled();
    await ui.type(within(dialog).getByLabelText('Reason'), 'first release setup');
    await ui.click(within(dialog).getByRole('button', { name: 'Switch it off' }));
    expect(await screen.findByText(/Switched off: any staff member can sign in/)).toBeVisible();
    expect(server.posted[0]).toEqual({
      url: '/v1/console/flags/staff.mfa.waived',
      body: {
        enabled: true,
        reason: 'first release setup',
        description: 'Switches staff two-step verification off for everyone',
      },
    });
  });

  it('shows the operator refusal in plain words and stays required', async () => {
    const { ui } = await enterConsole(
      '/console/flags',
      consoleServer({ refuse: { status: 409, title: 'mfa_waiver_not_allowed' } }),
    );
    await ui.click(await screen.findByRole('button', { name: 'Switch two-step verification off' }));
    const dialog = screen.getByRole('dialog', { name: 'Switch two-step verification off' });
    await ui.type(within(dialog).getByLabelText('Reason'), 'first release setup');
    await ui.click(within(dialog).getByRole('button', { name: 'Switch it off' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /has not allowed two-step verification to be switched off/,
    );
    expect(screen.getByText(/Required: every staff member must enter a code/)).toBeVisible();
  });

  it('turns it back on with a reason when it is off', async () => {
    const { ui, server } = await enterConsole(
      '/console/flags',
      consoleServer({ flagOn: 'staff.mfa.waived' }),
    );
    expect(await screen.findByText(/Switched off: any staff member can sign in/)).toBeVisible();
    await ui.click(screen.getByRole('button', { name: 'Require two-step verification' }));
    const dialog = screen.getByRole('dialog', { name: 'Require two-step verification' });
    await ui.type(within(dialog).getByLabelText('Reason'), 'release is done');
    await ui.click(within(dialog).getByRole('button', { name: 'Require it' }));
    expect(await screen.findByText(/Required: every staff member must enter a code/)).toBeVisible();
    expect(server.posted[0]?.body).toMatchObject({ enabled: false, reason: 'release is done' });
  });

  it('warns every signed-in staff member while it is off, without asking for a code', async () => {
    const server = consoleServer({ mfaWaived: true });
    renderApp('/sign-in', [admin], { api: server.base, fetchFn: server.fetchFn });
    const ui = userEvent.setup();
    await ui.type(await screen.findByLabelText('Email'), admin.email);
    await ui.type(screen.getByLabelText('Password'), admin.password);
    await ui.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText(/Two-step verification is switched off for all staff/),
    ).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Two-step verification' })).toBeNull();
  });

  it('shows no warning while it is required', async () => {
    await enterConsole('/console');
    await screen.findByRole('heading', { name: /overview/i });
    expect(screen.queryByText(/Two-step verification is switched off for all staff/)).toBeNull();
  });
});
