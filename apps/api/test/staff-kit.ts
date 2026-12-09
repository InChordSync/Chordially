import { expect } from 'vitest';
import type { FakeClock, startApp } from './helpers';
import { totpCode } from '../src/platform/totp';

export const ADMIN = { email: 'admin@chordially.test', password: 'correct-horse-battery' };
export const PASSWORD = 'a-long-password-1';
type Ctx = Awaited<ReturnType<typeof startApp>>;

/** Test helpers for staff sessions: sign in with MFA, create staff with roles, send authenticated requests. */
export function staffKit(ctx: () => Ctx, clock: FakeClock) {
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (path: string, token: string | null, body: unknown = {}) => {
    const r = ctx().http().post(path);
    return (token ? r.set(bearer(token)) : r).send(body as object);
  };
  const get = (path: string, token: string) => ctx().http().get(path).set(bearer(token));
  const secrets = new Map<string, string>();

  async function signIn(email: string, password: string) {
    const login = await post('/v1/staff/login', null, { email, password });
    expect(login.status).toBe(200);
    const token = login.body.sessionToken as string;
    if (login.body.mfa === 'enrol_required') {
      const secret = (await post('/v1/staff/mfa/enrol', token)).body.secret as string;
      secrets.set(email, secret);
      expect(
        (
          await post('/v1/staff/mfa/enrol/confirm', token, {
            code: totpCode(secret, clock.now().getTime()),
          })
        ).status,
      ).toBe(204);
    } else {
      clock.time = new Date(clock.time.getTime() + 30_000);
      expect(
        (
          await post('/v1/staff/mfa/verify', token, {
            code: totpCode(secrets.get(email) as string, clock.now().getTime()),
          })
        ).status,
      ).toBe(204);
    }
    return token;
  }

  /** Creates a staff member with one role and returns an MFA-verified session for them. */
  async function staffWith(adminToken: string, email: string, role: string, subjectId: string) {
    const created = await post('/v1/console/staff', adminToken, {
      email,
      password: PASSWORD,
      reason: 'onboarding',
    });
    expect(created.status).toBe(201);
    expect(
      (
        await post(`/v1/console/staff/${created.body.id}/assignments`, adminToken, {
          role,
          subjectId,
          reason: 'onboarding',
        })
      ).status,
    ).toBe(201);
    return { id: created.body.id as string, token: await signIn(email, PASSWORD) };
  }
  return { bearer, post, get, signIn, staffWith };
}
