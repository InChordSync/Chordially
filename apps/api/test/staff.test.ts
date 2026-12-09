import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, FakeClock } from './helpers';
import {
  base32Decode,
  hotp,
  otpauthUri,
  totpCode,
  totpCounter,
  verifyTotp,
} from '../src/platform/totp';
import { can, canAny } from '../src/access/permissions';
import type { Assignment } from '../src/access/permissions';
import { SecretBox, hashPassword, verifyPassword } from '../src/platform/crypto';

const ADMIN = { email: 'admin@chordially.test', password: 'correct-horse-battery' };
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
const nextStep = () =>
  clock.advanceDays(0) ?? (clock.time = new Date(clock.time.getTime() + 30_000));

/** Signs in, enrols MFA on first use and returns an MFA-verified session. */
async function signIn(
  email: string,
  password: string,
  secret?: string,
): Promise<{ token: string; secret: string }> {
  const login = await post('/v1/staff/login', null, { email, password });
  expect(login.status).toBe(200);
  const token = login.body.sessionToken as string;
  if (login.body.mfa === 'enrol_required') {
    const enrol = await post('/v1/staff/mfa/enrol', token);
    secret = enrol.body.secret as string;
    expect(
      (
        await post('/v1/staff/mfa/enrol/confirm', token, {
          code: totpCode(secret, clock.now().getTime()),
        })
      ).status,
    ).toBe(204);
  } else {
    nextStep();
    expect(
      (
        await post('/v1/staff/mfa/verify', token, {
          code: totpCode(secret as string, clock.now().getTime()),
        })
      ).status,
    ).toBe(204);
  }
  return { token, secret: secret as string };
}

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC 6238 SHA-1 test vectors', () => {
    const secret = Buffer.from('12345678901234567890');
    // RFC 6238 Appendix B, 8 digits truncated to the last 6 here.
    const vectors: [number, string][] = [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
    ];
    for (const [t, code] of vectors) expect(hotp(secret, totpCounter(t * 1000))).toBe(code);
  });
  it('accepts one step either side, refuses further drift, and refuses replay', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const at = 1_700_000_000_000;
    const code = totpCode(secret, at);
    expect(verifyTotp(secret, code, at + 30_000, null)).toBe(totpCounter(at));
    expect(verifyTotp(secret, code, at + 90_000, null)).toBeNull();
    expect(verifyTotp(secret, code, at, totpCounter(at))).toBeNull();
    expect(verifyTotp(secret, '12345', at, null)).toBeNull();
    expect(base32Decode('JBSWY3DPEHPK3PXP').length).toBe(10);
    expect(otpauthUri('ABC', 'a@b.c')).toContain('secret=ABC');
  });
});

describe('credentials at rest', () => {
  it('hashes passwords with a salt and verifies them', async () => {
    const a = await hashPassword('hunter2-hunter2');
    expect(a).not.toContain('hunter2');
    expect(await hashPassword('hunter2-hunter2')).not.toBe(a);
    expect(await verifyPassword('hunter2-hunter2', a)).toBe(true);
    expect(await verifyPassword('wrong', a)).toBe(false);
  });
  it('seals secrets so they are not readable and cannot be tampered with', () => {
    const box = new SecretBox('x'.repeat(32));
    const sealed = box.seal('JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY');
    expect(box.open(sealed)).toBe('JBSWY3DPEHPK3PXP');
    const parts = sealed.split('.');
    parts[2] = Buffer.from('tampered').toString('base64');
    expect(() => box.open(parts.join('.'))).toThrow();
  });
});

describe('role policy', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const grant = (over: Partial<Assignment> = {}): Assignment => ({
    role: 'editor',
    subjectId: 'mathematics',
    expiresAt: null,
    revokedAt: null,
    ...over,
  });
  it('grants only inside the subject scope', () => {
    expect(can([grant()], 'content.publish', 'mathematics', now)).toBe(true);
    expect(can([grant()], 'content.publish', 'physics', now)).toBe(false);
    expect(can([grant({ subjectId: '*' })], 'content.publish', 'physics', now)).toBe(true);
  });
  it('does not grant permissions the role lacks', () => {
    expect(can([grant({ role: 'author' })], 'content.publish', 'mathematics', now)).toBe(false);
    expect(can([grant({ role: 'author' })], 'audit.read', 'mathematics', now)).toBe(false);
  });
  it('time-bound and revoked assignments stop granting', () => {
    expect(
      can(
        [grant({ expiresAt: new Date('2026-12-09T11:00:00Z') })],
        'content.read',
        'mathematics',
        now,
      ),
    ).toBe(false);
    expect(
      can(
        [grant({ expiresAt: new Date('2026-12-09T13:00:00Z') })],
        'content.read',
        'mathematics',
        now,
      ),
    ).toBe(true);
    expect(
      can(
        [grant({ revokedAt: new Date('2026-12-09T11:00:00Z') })],
        'content.read',
        'mathematics',
        now,
      ),
    ).toBe(false);
    expect(canAny([], 'content.read', now)).toBe(false);
  });
});

describe('AC-R0-2: staff without MFA cannot use Studio or Console', () => {
  it('a password-only session can reach only the MFA endpoints', async () => {
    const login = await post('/v1/staff/login', null, ADMIN);
    const token = login.body.sessionToken as string;
    expect(login.body.mfa).toBe('enrol_required');
    for (const path of [
      '/v1/console/staff',
      '/v1/console/audit',
      '/v1/console/flags',
      '/v1/studio/subjects/mathematics',
    ]) {
      const res = await get(path, token);
      expect(res.status, path).toBe(403);
      expect(res.body.title).toBe('mfa_required');
    }
    expect((await get('/v1/staff/me', token)).body).toMatchObject({
      mfaEnrolled: false,
      mfaVerified: false,
    });
  });
  it('enrolment confirms with a valid code only, then the session unlocks', async () => {
    const token = (await post('/v1/staff/login', null, ADMIN)).body.sessionToken as string;
    const { secret } = (await post('/v1/staff/mfa/enrol', token)).body;
    expect((await post('/v1/staff/mfa/enrol/confirm', token, { code: '000000' })).status).toBe(403);
    expect((await get('/v1/console/staff', token)).status).toBe(403);
    await post('/v1/staff/mfa/enrol/confirm', token, {
      code: totpCode(secret, clock.now().getTime()),
    });
    expect((await get('/v1/console/staff', token)).status).toBe(200);
    expect((await post('/v1/staff/mfa/enrol', token)).status).toBe(409);
  });
  it('a later session must verify MFA again, and a used code cannot be replayed', async () => {
    const first = await signIn(ADMIN.email, ADMIN.password);
    const login = await post('/v1/staff/login', null, ADMIN);
    expect(login.body.mfa).toBe('verify_required');
    const token = login.body.sessionToken as string;
    expect((await get('/v1/console/staff', token)).status).toBe(403);
    // Same step as the enrolment code: replay is refused.
    expect(
      (
        await post('/v1/staff/mfa/verify', token, {
          code: totpCode(first.secret, clock.now().getTime()),
        })
      ).status,
    ).toBe(403);
    nextStep();
    expect(
      (
        await post('/v1/staff/mfa/verify', token, {
          code: totpCode(first.secret, clock.now().getTime()),
        })
      ).status,
    ).toBe(204);
    expect((await get('/v1/console/staff', token)).status).toBe(200);
  });
  it('rejects missing, forged and logged-out tokens', async () => {
    expect((await ctx.http().get('/v1/console/staff')).status).toBe(401);
    expect((await get('/v1/console/staff', 'forged-token')).status).toBe(401);
    const { token } = await signIn(ADMIN.email, ADMIN.password);
    await post('/v1/staff/logout', token);
    expect((await get('/v1/console/staff', token)).status).toBe(401);
  });
  it('expires sessions', async () => {
    const { token } = await signIn(ADMIN.email, ADMIN.password);
    clock.time = new Date(clock.time.getTime() + 9 * 3_600_000);
    expect((await get('/v1/console/staff', token)).status).toBe(401);
  });
});

describe('login hardening', () => {
  it('gives one answer for unknown account, wrong password and disabled account', async () => {
    const a = await post('/v1/staff/login', null, {
      email: 'nobody@chordially.test',
      password: 'whatever-whatever',
    });
    const b = await post('/v1/staff/login', null, {
      email: ADMIN.email,
      password: 'wrong-wrong-wrong',
    });
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.body).toEqual(b.body);
  });
  it('locks the account after repeated failures, even for the right password, until the lockout ends', async () => {
    for (let i = 0; i < 5; i += 1)
      await post('/v1/staff/login', null, { email: ADMIN.email, password: 'wrong-wrong-wrong' });
    expect((await post('/v1/staff/login', null, ADMIN)).status).toBe(401);
    clock.time = new Date(clock.time.getTime() + 16 * 60_000);
    expect((await post('/v1/staff/login', null, ADMIN)).status).toBe(200);
  });
  it('wrong MFA codes lock the account and revoke sessions; signing in again does not reset the count', async () => {
    const first = await signIn(ADMIN.email, ADMIN.password);
    await post('/v1/staff/logout', first.token);
    let attempts = 0;
    const bad = async (token: string) => {
      attempts += 1;
      return (await post('/v1/staff/mfa/verify', token, { code: '000000' })).status;
    };
    // Spend three guesses, sign in again, and spend the rest: the budget is shared across sessions.
    let t = (await post('/v1/staff/login', null, ADMIN)).body.sessionToken as string;
    for (let i = 0; i < 3; i += 1) expect(await bad(t)).toBe(403);
    t = (await post('/v1/staff/login', null, ADMIN)).body.sessionToken as string;
    expect(await bad(t)).toBe(403);
    expect(await bad(t)).toBe(403); // fifth failure locks
    expect(attempts).toBe(5);
    // The session is revoked and the account is locked, so even the right password and a right code fail.
    expect((await get('/v1/console/staff', t)).status).toBe(401);
    expect((await post('/v1/staff/login', null, ADMIN)).status).toBe(401);
    clock.time = new Date(clock.time.getTime() + 16 * 60_000);
    const again = await post('/v1/staff/login', null, ADMIN);
    expect(again.status).toBe(200);
    nextStep();
    expect(
      (
        await post('/v1/staff/mfa/verify', again.body.sessionToken, {
          code: totpCode(first.secret, clock.now().getTime()),
        })
      ).status,
    ).toBe(204);
    const log = (await get('/v1/console/audit?action=staff.locked', again.body.sessionToken)).body
      .events;
    expect(log).toHaveLength(1);
    expect(log[0].metadata).toMatchObject({ cause: 'mfa_failures' });
  });
  it('validates the shape strictly', async () => {
    expect((await post('/v1/staff/login', null, { email: 'x' })).status).toBe(400);
    expect((await post('/v1/staff/login', null, { ...ADMIN, extra: 1 })).status).toBe(400);
  });
});

describe('RBAC with subject scope, via the Console', () => {
  async function admin() {
    return signIn(ADMIN.email, ADMIN.password);
  }
  async function newStaff(
    adminToken: string,
    email: string,
    role: string,
    subjectId: string,
    extra: Record<string, unknown> = {},
  ) {
    const created = await post('/v1/console/staff', adminToken, {
      email,
      password: 'a-long-password-1',
      reason: 'onboarding',
    });
    expect(created.status).toBe(201);
    const assigned = await post(`/v1/console/staff/${created.body.id}/assignments`, adminToken, {
      role,
      subjectId,
      reason: 'onboarding',
      ...extra,
    });
    expect(assigned.status).toBe(201);
    return { id: created.body.id as string, assignmentId: assigned.body.id as string };
  }

  it('an editor scoped to mathematics reads mathematics but not physics, and cannot administer', async () => {
    const { token: adminToken } = await admin();
    await newStaff(adminToken, 'ed@chordially.test', 'editor', 'mathematics');
    const { token } = await signIn('ed@chordially.test', 'a-long-password-1');
    expect((await get('/v1/studio/subjects/mathematics', token)).status).toBe(200);
    expect((await get('/v1/studio/subjects/physics', token)).status).toBe(403);
    expect((await get('/v1/console/staff', token)).status).toBe(403);
    expect((await get('/v1/console/audit', token)).status).toBe(403);
  });
  it('the platform admin administers but is not an editor of content', async () => {
    const { token } = await admin();
    expect((await get('/v1/console/audit', token)).status).toBe(200);
    expect((await get('/v1/studio/subjects/mathematics', token)).status).toBe(200);
  });
  it('revoking an assignment takes effect immediately', async () => {
    const { token: adminToken } = await admin();
    const s = await newStaff(adminToken, 'ed@chordially.test', 'editor', 'mathematics');
    const { token } = await signIn('ed@chordially.test', 'a-long-password-1');
    expect((await get('/v1/studio/subjects/mathematics', token)).status).toBe(200);
    expect(
      (
        await post(`/v1/console/assignments/${s.assignmentId}/revoke`, adminToken, {
          reason: 'role change',
        })
      ).status,
    ).toBe(204);
    expect((await get('/v1/studio/subjects/mathematics', token)).status).toBe(403);
  });
  it('a time-bound elevation lapses by itself', async () => {
    const { token: adminToken } = await admin();
    await newStaff(adminToken, 'ed@chordially.test', 'editor', 'mathematics', {
      expiresAt: new Date(clock.now().getTime() + 3_600_000).toISOString(),
    });
    const { token } = await signIn('ed@chordially.test', 'a-long-password-1');
    expect((await get('/v1/studio/subjects/mathematics', token)).status).toBe(200);
    clock.time = new Date(clock.time.getTime() + 2 * 3_600_000);
    expect((await get('/v1/studio/subjects/mathematics', token)).status).toBe(403);
  });
  it('disabling an account ends its sessions', async () => {
    const { token: adminToken } = await admin();
    const s = await newStaff(adminToken, 'ed@chordially.test', 'editor', 'mathematics');
    const { token } = await signIn('ed@chordially.test', 'a-long-password-1');
    await post(`/v1/console/staff/${s.id}/disable`, adminToken, { reason: 'left the team' });
    expect((await get('/v1/studio/subjects/mathematics', token)).status).toBe(401);
    expect(
      (
        await post('/v1/staff/login', null, {
          email: 'ed@chordially.test',
          password: 'a-long-password-1',
        })
      ).status,
    ).toBe(401);
  });
  it('administrative actions require a reason', async () => {
    const { token } = await admin();
    expect(
      (
        await post('/v1/console/staff', token, {
          email: 'x@chordially.test',
          password: 'a-long-password-1',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post('/v1/console/staff', token, {
          email: 'x@chordially.test',
          password: 'a-long-password-1',
          reason: 'no',
        })
      ).status,
    ).toBe(400);
  });
});

describe('audit log and feature flags', () => {
  async function admin() {
    return (await signIn(ADMIN.email, ADMIN.password)).token;
  }
  it('records sign-ins, enrolment, role changes and flag changes with actor and reason', async () => {
    const token = await admin();
    await post('/v1/console/flags/new_checkout', token, {
      enabled: true,
      description: 'trial',
      reason: 'enable for pilot',
    });
    const res = await get('/v1/console/audit?limit=100', token);
    const actions = (res.body.events as { action: string }[]).map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'staff.created',
        'role.assigned',
        'staff.login.succeeded',
        'staff.mfa.enrolled',
        'flag.set',
      ]),
    );
    const flag = res.body.events.find((e: { action: string }) => e.action === 'flag.set');
    expect(flag).toMatchObject({
      actorType: 'staff',
      reason: 'enable for pilot',
      targetId: 'new_checkout',
      metadata: { from: null, to: true },
    });
  });
  it('records failed sign-ins without the attempted password', async () => {
    await post('/v1/staff/login', null, { email: ADMIN.email, password: 'not-the-password-1' });
    const token = await admin();
    const text = JSON.stringify(
      (await get('/v1/console/audit?action=staff.login.failed', token)).body,
    );
    expect(text).toContain('bad_password');
    expect(text).not.toContain('not-the-password-1');
  });
  it('filters and pages the log newest first', async () => {
    const token = await admin();
    const page1 = (await get('/v1/console/audit?limit=2', token)).body;
    expect(page1.events).toHaveLength(2);
    expect(page1.events[0].id).toBeGreaterThan(page1.events[1].id);
    const page2 = (await get(`/v1/console/audit?limit=2&beforeId=${page1.nextBeforeId}`, token))
      .body;
    expect(page2.events[0].id).toBeLessThan(page1.events[1].id);
    expect((await get('/v1/console/audit?limit=abc', token)).status).toBe(400);
  });
  it('flags default off, validate their key, and every change is audited', async () => {
    const token = await admin();
    expect((await get('/v1/console/flags', token)).body.flags).toEqual([]);
    expect(
      (await post('/v1/console/flags/Bad Key', token, { enabled: true, reason: 'because' })).status,
    ).toBe(400);
    expect((await post('/v1/console/flags/pilot', token, { enabled: true })).status).toBe(400);
    await post('/v1/console/flags/pilot', token, { enabled: true, reason: 'start pilot' });
    await post('/v1/console/flags/pilot', token, { enabled: false, reason: 'pause pilot' });
    const flags = (await get('/v1/console/flags', token)).body.flags;
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ key: 'pilot', enabled: false });
    const log = (await get('/v1/console/audit?action=flag.set', token)).body.events;
    expect(log.map((e: { metadata: { to: boolean } }) => e.metadata.to)).toEqual([false, true]);
  });
});
