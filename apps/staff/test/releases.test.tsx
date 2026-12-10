import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeApi, role } from './fake-api';
import type { FakeUser } from './fake-api';
import { signInThen } from './session-ui';
import type { PublicationStatus, VersionSummary } from '../src/lib/api';

const UNIT = 'mathematics.quadratic-equations';
const editor: FakeUser = {
  email: 'edith@chordially.test',
  password: 'pw-pw-pw-pw-1',
  roles: [role('editor')],
  mfaEnrolled: true,
};
const reviewer: FakeUser = { ...editor, email: 'rita@chordially.test', roles: [role('reviewer')] };

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const problem = (status: number, title: string) =>
  json(status, { type: 'about:blank', title, status });
const hash = (c: string) => c.repeat(64);
const ver = (
  id: string,
  label: string,
  state: VersionSummary['state'],
  authorId = 'a',
): VersionSummary => ({
  id,
  subjectId: 'mathematics',
  unitId: UNIT,
  label,
  state,
  contentHash: hash(id.slice(-1)),
  validation: { ok: true, problems: [] },
  authorId,
  createdAt: '2026-12-01T10:00:00.000Z',
  submittedAt: null,
});
const rel = (
  id: string,
  versionId: string,
  sequence: number,
  extra: Record<string, unknown> = {},
) => ({
  id,
  unitId: UNIT,
  versionId,
  contentHash: hash(versionId.slice(-1)),
  sequence,
  createdAt: '2026-12-02T10:00:00.000Z',
  createdBy: 'other-editor',
  withdrawnAt: null,
  restoresReleaseId: null,
  ...extra,
});

interface Options {
  production?: boolean;
  /** The next answer to a write, instead of performing it. */
  refuse?: { status: number; title: string } | 'network';
  publication?: Partial<PublicationStatus>;
  stagingAuthor?: string;
  /** Where production starts, and which releases production has served (default: #1, which it serves). */
  productionAt?: string;
  served?: string[];
}

/**
 * The Studio release endpoints as the server answers them, with a little state so reloads show the change: v1 is
 * live in production (#1), v2 on staging (#2), v3 is approved and waiting.
 */
function releaseServer(opts: Options = {}) {
  const base = createFakeApi([editor, reviewer]);
  const posted: { url: string; body: Record<string, unknown> }[] = [];
  let reads = 0;
  const versions = [
    ver('v1', '1.0.0', 'published'),
    ver('v2', '1.1.0', 'published', opts.stagingAuthor ?? 'a'),
    ver('v3', '1.2.0', 'approved'),
  ];
  const served = new Set(opts.served ?? ['r1']);
  const releases = [rel('r1', 'v1', 1), rel('r2', 'v2', 2)];
  const pointers: Record<'staging' | 'production', string | null> = {
    staging: 'r2',
    production: opts.productionAt ?? 'r1',
  };
  let refuse = opts.refuse;
  const S = '/v1/studio/subjects/mathematics';
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (!url.startsWith(S)) return base.fetchFn(input, init);
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (init.method === 'POST') {
      posted.push({ url, body });
      if (refuse === 'network') {
        refuse = undefined;
        throw new TypeError('Failed to fetch');
      }
      if (refuse) {
        const r = refuse;
        refuse = undefined;
        return problem(r.status, r.title);
      }
      const next = Math.max(...releases.map((r) => r.sequence)) + 1;
      if (url.endsWith('/publish')) {
        const id = url.split('/').at(-2) as string;
        const v = versions.find((x) => x.id === id)!;
        v.state = 'published';
        releases.push(rel(`r${next}`, id, next, { createdBy: 'u1' }));
        pointers.staging = `r${next}`;
        return json(200, { id, state: 'published', releaseId: `r${next}`, sequence: next });
      }
      if (url.endsWith('/promote')) {
        pointers.production = body['releaseId'] as string;
        served.add(pointers.production);
        return json(204, null);
      }
      if (url.endsWith('/rollback')) {
        const target = releases.find((r) => r.id === body['releaseId'])!;
        releases.push(rel(`r${next}`, target.versionId, next, { restoresReleaseId: target.id }));
        pointers[body['environment'] as 'staging' | 'production'] = `r${next}`;
        if (body['environment'] === 'production') served.add(`r${next}`);
        return json(200, {
          environment: body['environment'],
          releaseId: `r${next}`,
          sequence: next,
        });
      }
      if (url.endsWith('/withdraw')) {
        const id = url.split('/').at(-2) as string;
        versions.find((x) => x.id === id)!.state = 'withdrawn';
        for (const r of releases)
          if (r.versionId === id) r.withdrawnAt = '2026-12-10T10:00:00.000Z' as never;
        return json(200, { id, state: 'withdrawn' });
      }
    }
    if (url === `${S}/versions`) return json(200, { versions });
    if (url === `${S}/releases`) {
      reads += 1;
      return json(200, {
        releases: releases.map((r) => ({ ...r, servedInProduction: served.has(r.id) })),
        pointers: (['staging', 'production'] as const).map((environment) => ({
          unitId: UNIT,
          environment,
          releaseId: pointers[environment],
          updatedAt: '2026-12-02T10:00:00.000Z',
        })),
        environments: { staging: true, production: opts.production ?? true },
      });
    }
    if (url.startsWith(`${S}/releases/history`))
      return json(200, {
        unitId: UNIT,
        moves: [
          {
            id: 2,
            at: '2026-12-02T10:00:00.000Z',
            environment: 'production',
            from: null,
            to: 'r1',
            cause: 'promote',
            actorId: 'other-editor',
            reason: 'smoke tests passed',
          },
        ],
      });
    if (url.endsWith('/publication'))
      return json(200, {
        versionId: 'v3',
        unitId: UNIT,
        label: '1.2.0',
        state: 'approved',
        contentHash: hash('3'),
        authorId: 'a',
        approvedAt: null,
        publishedAt: null,
        eligible: true,
        reasons: [],
        validation: { ok: true },
        readiness: [],
        submittedReviews: 1,
        cleanReviews: 1,
        openBlockingFindings: 0,
        releases: [],
        staging: { releaseId: 'r2', sequence: 2, versionId: 'v2', contentHash: hash('2') },
        production: { releaseId: 'r1', sequence: 1, versionId: 'v1', contentHash: hash('1') },
        environments: { staging: true, production: true },
        ...opts.publication,
      } satisfies PublicationStatus);
    return problem(404, 'Not found');
  }) as typeof fetch;
  return { base, fetchFn, posted, reads: () => reads };
}

async function open(user = editor, opts: Options = {}) {
  const server = releaseServer(opts);
  const view = await signInThen(user, '/studio/releases', {
    api: server.base,
    fetchFn: server.fetchFn,
  });
  await screen.findByRole('heading', { name: 'Release history' });
  return { ...view, server };
}
const env = (name: string) => screen.getByRole('region', { name: `${name} environment` });

describe('Studio releases', () => {
  it('shows what staging and production serve, the release history and who moved what', async () => {
    await open();
    expect(env('Staging')).toHaveTextContent('Release #2');
    expect(env('Production')).toHaveTextContent('Release #1');
    expect(env('Production')).toHaveTextContent('Live');
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(table).toHaveTextContent('#2');
    expect(table).toHaveTextContent(hash('2').slice(0, 12));
    expect(await screen.findByText(/Promoted · Production nothing → #1/)).toBeInTheDocument();
    expect(screen.getByText(/smoke tests passed/)).toBeInTheDocument();
  });

  it('offers no actions without the publish permission', async () => {
    await open(reviewer);
    expect(screen.getByText(/need the publish permission/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Promote/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /publish…/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Withdraw/ })).toBeNull();
  });

  it('publishes an approved version after the server check, and reports the new release', async () => {
    const { ui, server } = await open();
    await ui.click(screen.getByRole('button', { name: 'Check and publish…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish to staging' });
    expect(within(dialog).getByText(hash('3'))).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Staging now serves');
    const go = within(dialog).getByRole('button', { name: 'Publish to staging' });
    expect(go).toBeDisabled();
    await ui.type(within(dialog).getByLabelText('Reason'), 'candidate for the pilot');
    await ui.click(go);
    expect(await screen.findByText(/Published 1\.2\.0 as release #3/)).toBeInTheDocument();
    expect(server.posted).toEqual([
      {
        url: '/v1/studio/subjects/mathematics/versions/v3/publish',
        body: { reason: 'candidate for the pilot' },
      },
    ]);
    await waitFor(() => expect(env('Staging')).toHaveTextContent('Release #3'));
    expect(env('Production')).toHaveTextContent('Release #1');
  });

  it('explains in plain words why a version cannot be published, and does not offer to send it', async () => {
    const { ui } = await open(editor, {
      publication: {
        eligible: false,
        reasons: ['not_ready_for_learners', 'two_person_rule'],
        readiness: ['QE7: 6 items; at least 12 are needed'],
      },
    });
    await ui.click(screen.getByRole('button', { name: 'Check and publish…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish to staging' });
    const why = within(dialog).getByRole('list', { name: 'Why publication is not available' });
    expect(why).toHaveTextContent('Not ready for learners yet');
    expect(why).toHaveTextContent('someone else has to publish it');
    expect(
      within(dialog).getByRole('list', { name: 'Why it is not ready for learners' }),
    ).toHaveTextContent('QE7');
    await ui.type(within(dialog).getByLabelText('Reason'), 'try anyway');
    expect(within(dialog).getByRole('button', { name: 'Publish to staging' })).toBeDisabled();
  });

  it('promotes the staging release, sending the production release that was shown', async () => {
    const { ui, server } = await open();
    await ui.click(within(env('Production')).getByRole('button', { name: 'Promote #2…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Promote #2 to production?' });
    expect(dialog).toHaveTextContent('Production now serves');
    expect(dialog).toHaveTextContent(hash('2'));
    await ui.type(within(dialog).getByLabelText('Reason'), 'checked on staging');
    const go = within(dialog).getByRole('button', { name: 'Promote' });
    expect(go).toBeDisabled(); // the staging check has not been confirmed
    await ui.click(within(dialog).getByRole('checkbox'));
    await ui.click(go);
    expect(await screen.findByText(/Promoted release #2 to production/)).toBeInTheDocument();
    expect(server.posted[0]?.body).toEqual({
      unitId: UNIT,
      releaseId: 'r2',
      reason: 'checked on staging',
      expectedProductionReleaseId: 'r1',
    });
    await waitFor(() => expect(env('Production')).toHaveTextContent('Release #2'));
  });

  it('a stale pointer keeps the dialog open, explains, and reads the releases again', async () => {
    const { ui, server } = await open(editor, { refuse: { status: 409, title: 'pointer_moved' } });
    const before = server.reads();
    await ui.click(within(env('Production')).getByRole('button', { name: 'Promote #2…' }));
    const dialog = await screen.findByRole('dialog');
    await ui.type(within(dialog).getByLabelText('Reason'), 'checked on staging');
    await ui.click(within(dialog).getByRole('checkbox'));
    await ui.click(within(dialog).getByRole('button', { name: 'Promote' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Someone changed this environment after you opened the page',
    );
    await waitFor(() => expect(server.reads()).toBeGreaterThan(before));
    expect(screen.queryByText(/Promoted release/)).toBeNull();
  });

  it('a failed request claims nothing and keeps the dialog open', async () => {
    const { ui } = await open(editor, { refuse: 'network' });
    await ui.click(screen.getByRole('button', { name: 'Check and publish…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish to staging' });
    await ui.type(within(dialog).getByLabelText('Reason'), 'candidate for the pilot');
    await ui.click(within(dialog).getByRole('button', { name: 'Publish to staging' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Nothing is assumed to have changed',
    );
    expect(env('Staging')).toHaveTextContent('Release #2');
  });

  it("a server refusal is shown as the server's reason", async () => {
    const { ui } = await open(editor, { refuse: { status: 403, title: 'two_person_rule' } });
    await ui.click(within(env('Production')).getByRole('button', { name: 'Promote #2…' }));
    const dialog = await screen.findByRole('dialog');
    await ui.type(within(dialog).getByLabelText('Reason'), 'checked on staging');
    await ui.click(within(dialog).getByRole('checkbox'));
    await ui.click(within(dialog).getByRole('button', { name: 'Promote' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'You wrote this content, so someone else has to put it in front of learners.',
    );
  });

  it('tells authors they cannot promote their own content', async () => {
    const { ui } = await open(editor, { stagingAuthor: 'u1' });
    await ui.click(within(env('Production')).getByRole('button', { name: 'Promote #2…' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('someone else has to promote it');
    await ui.type(within(dialog).getByLabelText('Reason'), 'checked on staging');
    await ui.click(within(dialog).getByRole('checkbox'));
    expect(within(dialog).getByRole('button', { name: 'Promote' })).toBeDisabled();
  });

  it('shows production as unavailable when the deployment has none, with no production actions', async () => {
    await open(editor, { production: false });
    expect(env('Production')).toHaveTextContent('Not available');
    expect(env('Production')).toHaveTextContent('No production environment is configured');
    expect(within(env('Production')).queryByRole('button')).toBeNull();
  });

  it('rolls production back through a new release to an older one only', async () => {
    const { ui, server } = await open();
    // Promote #2 first so there is an older release to go back to.
    await ui.click(within(env('Production')).getByRole('button', { name: 'Promote #2…' }));
    let dialog = await screen.findByRole('dialog');
    await ui.type(within(dialog).getByLabelText('Reason'), 'checked on staging');
    await ui.click(within(dialog).getByRole('checkbox'));
    await ui.click(within(dialog).getByRole('button', { name: 'Promote' }));
    await waitFor(() => expect(env('Production')).toHaveTextContent('Release #2'));

    await ui.click(
      within(env('Production')).getByRole('button', { name: 'Roll back production…' }),
    );
    dialog = await screen.findByRole('dialog', { name: 'Roll back production' });
    const options = within(dialog).getAllByRole('radio');
    expect(options).toHaveLength(1);
    expect(options[0]?.closest('label')).toHaveTextContent('Release #1');
    expect(dialog).toHaveTextContent('Earlier releases are kept exactly as they are');
    await ui.type(within(dialog).getByLabelText('Reason'), 'regression in 1.1.0');
    await ui.click(within(dialog).getByRole('checkbox'));
    await ui.click(within(dialog).getByRole('button', { name: 'Create release #3' }));
    expect(await screen.findByText(/Created release #3, restoring #1/)).toBeInTheDocument();
    expect(server.posted.at(-1)?.body).toEqual({
      unitId: UNIT,
      environment: 'production',
      releaseId: 'r1',
      reason: 'regression in 1.1.0',
      expectedReleaseId: 'r2',
    });
    await waitFor(() => expect(screen.getByRole('table')).toHaveTextContent('Restores #1'));
  });

  it('never offers a release that only reached staging as a production rollback target', async () => {
    // Production serves #2; #1 is older but was only ever on staging.
    const { ui } = await open(editor, { productionAt: 'r2', served: ['r2'] });
    await ui.click(
      within(env('Production')).getByRole('button', { name: 'Roll back production…' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Roll back production' });
    expect(within(dialog).queryAllByRole('radio')).toHaveLength(0);
    expect(dialog).toHaveTextContent('no older live release that production has served');
  });

  it('explains a refusal of a release production never served', async () => {
    const { ui } = await open(editor, {
      refuse: { status: 409, title: 'not_served_in_production' },
      productionAt: 'r2',
      served: ['r1', 'r2'],
    });
    await ui.click(
      within(env('Production')).getByRole('button', { name: 'Roll back production…' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Roll back production' });
    await ui.type(within(dialog).getByLabelText('Reason'), 'regression in 1.1.0');
    await ui.click(within(dialog).getByRole('checkbox'));
    await ui.click(within(dialog).getByRole('button', { name: /^Create release #/ }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Production has never served that release',
    );
  });

  it('withdraws a version after an explicit confirmation, and keeps its releases in the history', async () => {
    const { ui, server } = await open();
    const row = screen.getByText('1.1.0', { selector: 'b' }).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Live in staging');
    await ui.click(within(row).getByRole('button', { name: 'Withdraw…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw 1.1.0?' });
    expect(dialog).toHaveTextContent('It is live in staging');
    await ui.type(within(dialog).getByLabelText('Reason'), 'wrong key in Q2.3');
    const go = within(dialog).getByRole('button', { name: 'Withdraw version' });
    expect(go).toBeDisabled();
    await ui.click(within(dialog).getByRole('checkbox'));
    await ui.click(go);
    expect(await screen.findByText(/Withdrew 1\.1\.0/)).toBeInTheDocument();
    expect(server.posted.at(-1)).toEqual({
      url: '/v1/studio/subjects/mathematics/versions/v2/withdraw',
      body: { reason: 'wrong key in Q2.3' },
    });
    await waitFor(() => expect(screen.getByRole('table')).toHaveTextContent('Withdrawn'));
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
  });
});
