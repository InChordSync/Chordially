import { afterEach, describe, expect, it } from 'vitest';
import { FlagsService } from '../src/flags/flags.service';
import { totpCode } from '../src/platform/totp';
import { FakeClock, startApp } from './helpers';

/**
 * An administrator can switch staff MFA off for everyone from the Console, but only when the operator allows it
 * (STAFF_MFA_WAIVER=allowed) and only from a session that completed MFA itself. Everything else keeps MFA mandatory.
 */
const ADMIN = { email: 'admin@chordially.test', password: 'correct-horse-battery' };
const FLAG = 'staff.mfa.waived';
const REASON = 'MFA is off while the first release is prepared';

let ctx: Awaited<ReturnType<typeof startApp>>;
let clock: FakeClock;
let secret = '';
afterEach(async () => {
  await ctx.app.close();
});

async function start(waiver?: 'allowed' | 'forbidden') {
  clock = new FakeClock();
  ctx = await startApp(
    {
      BOOTSTRAP_ADMIN_EMAIL: ADMIN.email,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password,
      ...(waiver ? { STAFF_MFA_WAIVER: waiver } : {}),
    },
    clock,
  );
}
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const post = (path: string, token: string | null, body: unknown = {}) => {
  const r = ctx.http().post(path);
  return (token ? r.set(bearer(token)) : r).send(body as object);
};
const get = (path: string, token: string) => ctx.http().get(path).set(bearer(token));
const passwordOnly = async () =>
  (await post('/v1/staff/login', null, ADMIN)).body.sessionToken as string;

/** An MFA-verified administrator session (enrols on the first call, verifies afterwards). */
async function verifiedAdmin() {
  const login = await post('/v1/staff/login', null, ADMIN);
  const token = login.body.sessionToken as string;
  if (login.body.mfa === 'enrol_required') {
    secret = (await post('/v1/staff/mfa/enrol', token)).body.secret as string;
  } else {
    clock.time = new Date(clock.time.getTime() + 30_000);
  }
  const path = login.body.mfa === 'enrol_required' ? 'enrol/confirm' : 'verify';
  const res = await post(`/v1/staff/mfa/${path}`, token, {
    code: totpCode(secret, clock.now().getTime()),
  });
  expect(res.status).toBe(204);
  return token;
}
const setWaiver = (token: string, enabled: boolean) =>
  post(`/v1/console/flags/${FLAG}`, token, { enabled, reason: REASON });

describe('staff MFA stays mandatory unless the operator allows it to be waived', () => {
  it('refuses to switch MFA off when the operator has not allowed it, and changes nothing', async () => {
    await start();
    const admin = await verifiedAdmin();
    const res = await setWaiver(admin, true);
    expect(res.status).toBe(409);
    expect(res.body.title).toBe('mfa_waiver_not_allowed');
    expect((await get('/v1/console/flags', admin)).body.flags).toEqual([]);
    expect((await get('/v1/console/staff', await passwordOnly())).status).toBe(403);
  });

  it('keeps MFA mandatory with an explicit forbidden setting', async () => {
    await start('forbidden');
    const admin = await verifiedAdmin();
    expect((await setWaiver(admin, true)).status).toBe(409);
  });

  it('ignores the flag when the operator forbids waiving, even if it is set in the database', async () => {
    await start('forbidden');
    await ctx.app
      .get(FlagsService)
      .set(FLAG, true, 'set behind the API in a test', 'actor-1', REASON);
    const token = await passwordOnly();
    expect((await get('/v1/console/staff', token)).status).toBe(403);
    expect((await get('/v1/staff/me', token)).body).toMatchObject({
      mfaVerified: false,
      mfaWaived: false,
    });
  });

  it('keeps MFA mandatory while the flag is unset or off, with waiving allowed', async () => {
    await start('allowed');
    const token = await passwordOnly();
    expect((await get('/v1/console/staff', token)).status).toBe(403);
    const admin = await verifiedAdmin();
    await setWaiver(admin, false);
    expect((await get('/v1/console/staff', await passwordOnly())).status).toBe(403);
  });
});

describe('switching MFA off from the Console', () => {
  it('lets a password-only session use Studio and Console while it is off, and not after it is back on', async () => {
    await start('allowed');
    const admin = await verifiedAdmin();
    const on = await setWaiver(admin, true);
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ key: FLAG, enabled: true });

    const token = await passwordOnly();
    expect((await get('/v1/console/staff', token)).status).toBe(200);
    expect((await get('/v1/studio/subjects/mathematics', token)).status).toBe(200);
    expect((await get('/v1/staff/me', token)).body).toMatchObject({
      mfaEnrolled: true,
      mfaVerified: true,
      mfaWaived: true,
    });

    // Switching it back on takes effect at once, for sessions that already exist.
    expect((await setWaiver(token, false)).status).toBe(200);
    expect((await get('/v1/console/staff', token)).status).toBe(403);
    expect((await get('/v1/staff/me', token)).body).toMatchObject({
      mfaVerified: false,
      mfaWaived: false,
    });
  });

  it('still lets staff enrol and verify MFA while it is off', async () => {
    await start('allowed');
    const admin = await verifiedAdmin();
    await setWaiver(admin, true);
    const token = await passwordOnly();
    clock.time = new Date(clock.time.getTime() + 30_000);
    const res = await post('/v1/staff/mfa/verify', token, {
      code: totpCode(secret, clock.now().getTime()),
    });
    expect(res.status).toBe(204);
  });

  it('refuses to switch MFA off from a session that has not completed MFA itself', async () => {
    await start('allowed');
    const admin = await verifiedAdmin();
    await setWaiver(admin, true);
    // MFA is waived now, so a password-only session works, but it may not (re)assert the waiver.
    const token = await passwordOnly();
    const res = await setWaiver(token, true);
    expect(res.status).toBe(403);
    expect(res.body.title).toBe('mfa_required');
  });

  it('needs the flags permission across every subject, and a reason', async () => {
    await start('allowed');
    const admin = await verifiedAdmin();
    const noReason = await post(`/v1/console/flags/${FLAG}`, admin, { enabled: true });
    expect(noReason.status).toBe(400);
    expect((await get('/v1/console/flags', admin)).body.flags).toEqual([]);
    expect(
      (await post(`/v1/console/flags/${FLAG}`, null, { enabled: true, reason: REASON })).status,
    ).toBe(401);
  });

  it('records the change and every sign-in made while it is off in the audit log', async () => {
    await start('allowed');
    const admin = await verifiedAdmin();
    await setWaiver(admin, true);
    await passwordOnly();
    await setWaiver(admin, false);
    const events = (await get('/v1/console/audit?limit=100', admin)).body.events as {
      action: string;
      reason?: string;
      metadata: Record<string, unknown>;
    }[];
    const flagEvents = events.filter((e) => e.action === 'flag.set');
    expect(flagEvents.map((e) => e.metadata)).toEqual(
      expect.arrayContaining([
        { from: null, to: true },
        { from: true, to: false },
      ]),
    );
    expect(flagEvents.every((e) => e.reason === REASON)).toBe(true);
    const waivedSignIns = events.filter(
      (e) => e.action === 'staff.login.succeeded' && e.metadata['mfaWaived'] === true,
    );
    expect(waivedSignIns).toHaveLength(1);
  });
});
