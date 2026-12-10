import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { totpCode } from '../src/platform/totp';
import { FakeClock, startApp } from './helpers';

/** L2 Console: server-side least privilege, no self-escalation, lockout safeguards and a redacted, read-only audit view. */
const ADMIN = { email: 'admin@chordially.test', password: 'correct-horse-battery' };
const PASSWORD = 'a-long-password-1';
let ctx: Awaited<ReturnType<typeof startApp>>;
let clock: FakeClock;
beforeEach(async () => {
  clock = new FakeClock();
  ctx = await startApp(
    { BOOTSTRAP_ADMIN_EMAIL: ADMIN.email, BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password },
    clock,
  );
});
afterEach(async () => {
  await ctx.app.close();
});

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const post = (path: string, token: string | null, body: unknown = {}) => {
  const r = ctx.http().post(path);
  return (token ? r.set(bearer(token)) : r).send(body as object);
};
const get = (path: string, token: string) => ctx.http().get(path).set(bearer(token));

async function signIn(email: string, password: string, enrol = true): Promise<string> {
  const login = await post('/v1/staff/login', null, { email, password });
  expect(login.status).toBe(200);
  const token = login.body.sessionToken as string;
  if (!enrol) return token;
  const enrolment = await post('/v1/staff/mfa/enrol', token);
  const secret = enrolment.body.secret as string;
  const confirmed = await post('/v1/staff/mfa/enrol/confirm', token, {
    code: totpCode(secret, clock.now().getTime()),
  });
  expect(confirmed.status).toBe(204);
  return token;
}

async function staffWith(admin: string, email: string, role: string, subjectId: string) {
  const created = await post('/v1/console/staff', admin, {
    email,
    password: PASSWORD,
    reason: 'onboarding',
  });
  expect(created.status).toBe(201);
  const assigned = await post(`/v1/console/staff/${created.body.id}/assignments`, admin, {
    role,
    subjectId,
    reason: 'onboarding',
  });
  expect(assigned.status).toBe(201);
  return { id: created.body.id as string, assignmentId: assigned.body.id as string };
}

describe('Console overview', () => {
  it('shows health, metrics, release status, staff, flags and recent events to a global administrator', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    await post('/v1/console/flags/pilot', admin, { enabled: true, reason: 'start the pilot' });
    const res = await get('/v1/console/overview', admin);
    expect(res.status).toBe(200);
    expect(res.body.health).toMatchObject({ api: 'ok', database: 'ok', store: 'memory' });
    expect(res.body.metrics.requests).toBeGreaterThan(0);
    expect(res.body.content).toMatchObject({
      subjectId: 'mathematics',
      production: { withdrawn: false },
    });
    expect(res.body.content.production.releaseId).toEqual(expect.any(String));
    expect(res.body.staff).toMatchObject({ total: 1, disabled: 0, withoutMfa: 0 });
    expect(res.body.flags).toEqual({ total: 1, enabled: 1 });
    expect(res.body.events.length).toBeGreaterThan(0);
    // The bootstrap account's email is masked wherever an event recorded it.
    expect(JSON.stringify(res.body)).not.toContain(ADMIN.email);
  });

  it('refuses people without a Console permission, sessions without MFA and missing sessions', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    await staffWith(admin, 'author@chordially.test', 'author', 'mathematics');
    const author = await signIn('author@chordially.test', PASSWORD);
    expect((await get('/v1/console/overview', author)).status).toBe(403);
    const noMfa = await signIn(ADMIN.email, ADMIN.password, false);
    expect((await get('/v1/console/overview', noMfa)).status).toBe(403);
    expect((await ctx.http().get('/v1/console/overview')).status).toBe(401);
  });

  it('a subject-scoped administrator sees the content status but no platform-wide sections', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    await staffWith(admin, 'maths-admin@chordially.test', 'platform_admin', 'mathematics');
    const scoped = await signIn('maths-admin@chordially.test', PASSWORD);
    const res = await get('/v1/console/overview', scoped);
    expect(res.status).toBe(200);
    expect(res.body.content).not.toBeNull();
    expect(res.body.staff).toBeNull();
    expect(res.body.flags).toBeNull();
    expect(res.body.events).toBeNull();
  });
});

describe('staff and role administration: least privilege', () => {
  it('a subject-scoped administrator works only in their subject and cannot act platform-wide', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    await staffWith(admin, 'maths-admin@chordially.test', 'platform_admin', 'mathematics');
    const physics = await staffWith(admin, 'phys@chordially.test', 'editor', 'physics');
    const maths = await staffWith(admin, 'maths@chordially.test', 'author', 'mathematics');
    const scoped = await signIn('maths-admin@chordially.test', PASSWORD);

    // Platform-wide actions.
    const created = await post('/v1/console/staff', scoped, {
      email: 'new@chordially.test',
      password: PASSWORD,
      reason: 'onboarding',
    });
    expect(created.status).toBe(403);
    expect(JSON.stringify(created.body)).toContain('global_scope_required');
    expect(
      (await post(`/v1/console/staff/${maths.id}/disable`, scoped, { reason: 'left team' })).status,
    ).toBe(403);
    expect((await get('/v1/console/flags', scoped)).status).toBe(403);
    expect(
      (await post('/v1/console/flags/pilot', scoped, { enabled: true, reason: 'try it out' }))
        .status,
    ).toBe(403);

    // Cross-subject: no granting, revoking or seeing roles elsewhere.
    expect(
      (
        await post(`/v1/console/staff/${maths.id}/assignments`, scoped, {
          role: 'editor',
          subjectId: 'physics',
          reason: 'cover for a colleague',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post(`/v1/console/staff/${maths.id}/assignments`, scoped, {
          role: 'platform_admin',
          subjectId: '*',
          reason: 'escalate myself',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post(`/v1/console/assignments/${physics.assignmentId}/revoke`, scoped, {
          reason: 'not mine to revoke',
        })
      ).status,
    ).toBe(404);
    const listed = (await get('/v1/console/staff', scoped)).body.staff as {
      email: string;
      assignments: { subjectId: string }[];
    }[];
    expect(listed.flatMap((s) => s.assignments.map((a) => a.subjectId))).toEqual(
      expect.not.arrayContaining(['physics', '*']),
    );
    // No secrets are ever listed.
    expect(JSON.stringify(listed)).not.toMatch(/passwordHash|totpSecret|tokenHash/);

    // Within the subject it may administer.
    expect(
      (
        await post(`/v1/console/staff/${maths.id}/assignments`, scoped, {
          role: 'reviewer',
          subjectId: 'mathematics',
          reason: 'second reviewer',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await post(`/v1/console/assignments/${maths.assignmentId}/revoke`, scoped, {
          reason: 'role change',
        })
      ).status,
    ).toBe(204);
  });

  it('nobody grants themselves a role or disables their own account', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    const me = (await get('/v1/staff/me', admin)).body as { id: string };
    expect(
      (
        await post(`/v1/console/staff/${me.id}/assignments`, admin, {
          role: 'editor',
          subjectId: 'mathematics',
          reason: 'publish my own work',
        })
      ).status,
    ).toBe(403);
    expect(
      (await post(`/v1/console/staff/${me.id}/disable`, admin, { reason: 'mistake' })).status,
    ).toBe(403);
  });

  it('refuses to remove the last global administrator, and allows it once another exists', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    const me = (await get('/v1/staff/me', admin)).body as { id: string };
    const own = (
      (await get('/v1/console/staff', admin)).body.staff as {
        id: string;
        assignments: { id: string }[];
      }[]
    ).find((s) => s.id === me.id)?.assignments[0]?.id as string;
    const refused = await post(`/v1/console/assignments/${own}/revoke`, admin, {
      reason: 'step down',
    });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('last_global_admin');

    const second = await staffWith(admin, 'admin2@chordially.test', 'platform_admin', '*');
    // Until the second administrator has enrolled MFA they cannot administer, so they do not count.
    expect(
      (await post(`/v1/console/assignments/${own}/revoke`, admin, { reason: 'step down' })).status,
    ).toBe(409);
    await signIn('admin2@chordially.test', PASSWORD);
    expect(
      (await post(`/v1/console/assignments/${own}/revoke`, admin, { reason: 'step down' })).status,
    ).toBe(204);
    expect(second.id).toEqual(expect.any(String));
  });

  it('a disabled account cannot be given a role', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    const s = await staffWith(admin, 'gone@chordially.test', 'author', 'mathematics');
    await post(`/v1/console/staff/${s.id}/disable`, admin, { reason: 'left the team' });
    expect(
      (
        await post(`/v1/console/staff/${s.id}/assignments`, admin, {
          role: 'author',
          subjectId: 'mathematics',
          reason: 'came back',
        })
      ).status,
    ).toBe(409);
  });
});

describe('audit search', () => {
  it('filters by actor, action, subject, resource and time, and masks personal data', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    const s = await staffWith(admin, 'rev@chordially.test', 'reviewer', 'mathematics');
    const all = (await get('/v1/console/audit?limit=200', admin)).body.events as {
      id: number;
      action: string;
      actorId: string | null;
      targetType: string;
      targetId: string;
      at: string;
      metadata: Record<string, unknown>;
    }[];
    expect(JSON.stringify(all)).not.toContain('rev@chordially.test');
    const created = all.find((e) => e.action === 'staff.created' && e.targetId === s.id);
    expect(created?.metadata['email']).toBe('r***@chordially.test');

    const byAction = (await get('/v1/console/audit?action=role.assigned', admin)).body.events;
    expect(byAction.every((e: { action: string }) => e.action === 'role.assigned')).toBe(true);
    const byResource = (await get(`/v1/console/audit?targetType=staff&targetId=${s.id}`, admin))
      .body.events;
    expect(byResource.map((e: { action: string }) => e.action).sort()).toEqual([
      'role.assigned',
      'staff.created',
    ]);
    const actor = created?.actorId as string;
    const byActor = (await get(`/v1/console/audit?actorId=${actor}`, admin)).body.events;
    expect(byActor.every((e: { actorId: string }) => e.actorId === actor)).toBe(true);
    const future = new Date(clock.now().getTime() + 86_400_000).toISOString();
    expect((await get(`/v1/console/audit?from=${future}`, admin)).body.events).toEqual([]);
    const bySubject = (await get('/v1/console/audit?subjectId=mathematics&limit=200', admin)).body
      .events as { metadata: { subjectId?: string } }[];
    expect(bySubject.length).toBeGreaterThan(0);
    expect(bySubject.every((e) => e.metadata.subjectId === 'mathematics')).toBe(true);
  });

  it('a subject-scoped reader must name a subject they hold, and sees only that subject', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    await staffWith(admin, 'maths-admin@chordially.test', 'platform_admin', 'mathematics');
    const scoped = await signIn('maths-admin@chordially.test', PASSWORD);
    expect((await get('/v1/console/audit', scoped)).status).toBe(403);
    expect((await get('/v1/console/audit?subjectId=physics', scoped)).status).toBe(403);
    const mine = await get('/v1/console/audit?subjectId=mathematics', scoped);
    expect(mine.status).toBe(200);
    expect(
      (mine.body.events as { metadata: { subjectId?: string } }[]).every(
        (e) => e.metadata.subjectId === 'mathematics',
      ),
    ).toBe(true);
  });

  it('never contains reviewer note text, and offers no way to change or delete entries', async () => {
    const admin = await signIn(ADMIN.email, ADMIN.password);
    await staffWith(admin, 'rev@chordially.test', 'reviewer', 'mathematics');
    const reviewer = await signIn('rev@chordially.test', PASSWORD);
    const versions = (await get('/v1/studio/subjects/mathematics/versions', reviewer)).body
      .versions as { id: string }[];
    const note = await post(
      `/v1/studio/subjects/mathematics/versions/${versions[0]?.id}/notes`,
      reviewer,
      { source: 'human', text: 'private-note-text-xyz' },
    );
    expect(note.status).toBe(201);
    const text = JSON.stringify((await get('/v1/console/audit?limit=200', admin)).body);
    expect(text).toContain('content.note.added');
    expect(text).not.toContain('private-note-text-xyz');

    for (const method of ['put', 'patch', 'delete'] as const) {
      const res = await ctx.http()[method]('/v1/console/audit').set(bearer(admin)).send({});
      expect(res.status, method).toBe(404);
    }
    const id = (await get('/v1/console/audit?limit=1', admin)).body.events[0].id as number;
    expect((await ctx.http().delete(`/v1/console/audit/${id}`).set(bearer(admin))).status).toBe(
      404,
    );
  });
});
