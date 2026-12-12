import { afterEach, describe, expect, it } from 'vitest';
import { totpCode } from '../src/platform/totp';
import { FakeClock, startApp } from './helpers';

/**
 * A reload resumes the staff session through an HttpOnly cookie set at sign-in. The cookie carries the session
 * token itself, so it adds no lifetime and never changes the session's MFA state.
 */
const ADMIN = { email: 'admin@chordially.test', password: 'correct-horse-battery' };

let ctx: Awaited<ReturnType<typeof startApp>>;
let clock: FakeClock;
afterEach(async () => {
  await ctx.app.close();
});
async function start() {
  clock = new FakeClock();
  ctx = await startApp(
    { BOOTSTRAP_ADMIN_EMAIL: ADMIN.email, BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password },
    clock,
  );
}
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const cookieOf = (res: { headers: Record<string, unknown> }) =>
  ((res.headers['set-cookie'] as string[] | undefined) ?? []).find((c) =>
    c.startsWith('chordially_staff='),
  );
const sent = (setCookie: string) => setCookie.split(';')[0] as string;
const resume = (cookie?: string) => {
  const r = ctx.http().post('/v1/staff/session/resume');
  return (cookie ? r.set('Cookie', cookie) : r).send();
};
const login = () => ctx.http().post('/v1/staff/login').send(ADMIN);

describe('staff session resume', () => {
  it('sets an HttpOnly, SameSite=Strict cookie scoped to the resume path at sign-in', async () => {
    await start();
    const res = await login();
    const c = cookieOf(res);
    expect(c).toBeDefined();
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Strict/i);
    expect(c).toMatch(/Path=\/v1\/staff\/session/);
    expect(res.headers['cache-control']).toBe('no-store');
    // The token is the session's own bearer token, nothing longer-lived.
    expect(decodeURIComponent(sent(c as string).split('=')[1] as string)).toBe(
      res.body.sessionToken,
    );
  });

  it('resumes the same session with the same expiry and a working token', async () => {
    await start();
    const res = await login();
    const out = await resume(sent(cookieOf(res) as string));
    expect(out.status).toBe(200);
    expect(out.body.sessionToken).toBe(res.body.sessionToken);
    expect(out.body.expiresAt).toBe(res.body.expiresAt);
    const me = await ctx.http().get('/v1/staff/me').set(bearer(out.body.sessionToken));
    expect(me.status).toBe(200);
  });

  it('keeps the MFA state: a password-only session resumes password-only and stays blocked', async () => {
    await start();
    const res = await login();
    const out = await resume(sent(cookieOf(res) as string));
    expect(out.body.mfa).toBe('enrol_required');
    const blocked = await ctx.http().get('/v1/console/staff').set(bearer(out.body.sessionToken));
    expect(blocked.status).toBe(403);
  });

  it('resumes a verified session as verified', async () => {
    await start();
    const res = await login();
    const token = res.body.sessionToken as string;
    const secret = (await ctx.http().post('/v1/staff/mfa/enrol').set(bearer(token)).send({})).body
      .secret as string;
    const ok = await ctx
      .http()
      .post('/v1/staff/mfa/enrol/confirm')
      .set(bearer(token))
      .send({ code: totpCode(secret, clock.now().getTime()) });
    expect(ok.status).toBe(204);
    const out = await resume(sent(cookieOf(res) as string));
    expect(out.body.mfa).toBe('verified');
    const allowed = await ctx.http().get('/v1/console/staff').set(bearer(token));
    expect(allowed.status).toBe(200);
  });

  it('refuses with no cookie, a forged cookie or a malformed one, and clears the cookie', async () => {
    await start();
    expect((await resume()).status).toBe(401);
    const forged = await resume('chordially_staff=not-a-real-token');
    expect(forged.status).toBe(401);
    expect(cookieOf(forged)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await resume('chordially_staff=%E0%A4%A')).status).toBe(401);
  });

  it('does not resume after sign-out, and sign-out clears the cookie', async () => {
    await start();
    const res = await login();
    const cookie = sent(cookieOf(res) as string);
    const out = await ctx.http().post('/v1/staff/logout').set(bearer(res.body.sessionToken)).send();
    expect(out.status).toBe(204);
    expect(cookieOf(out)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await resume(cookie)).status).toBe(401);
  });

  it('does not resume once the session has expired', async () => {
    await start();
    const res = await login();
    clock.time = new Date(Date.parse(res.body.expiresAt) + 1000);
    expect((await resume(sent(cookieOf(res) as string))).status).toBe(401);
  });

  it('audits each resume and records no new sign-in', async () => {
    await start();
    const res = await login();
    const token = res.body.sessionToken as string;
    const secret = (await ctx.http().post('/v1/staff/mfa/enrol').set(bearer(token)).send({})).body
      .secret as string;
    await ctx
      .http()
      .post('/v1/staff/mfa/enrol/confirm')
      .set(bearer(token))
      .send({ code: totpCode(secret, clock.now().getTime()) });
    await resume(sent(cookieOf(res) as string));
    const events = (await ctx.http().get('/v1/console/audit?limit=100').set(bearer(token))).body
      .events as { action: string }[];
    const names = events.map((e) => e.action);
    expect(names.filter((n) => n === 'staff.session.resumed')).toHaveLength(1);
    expect(names.filter((n) => n === 'staff.login.succeeded')).toHaveLength(1);
  });
});
