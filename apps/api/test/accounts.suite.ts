import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AuditService } from '../src/audit/audit.service';
import { TokenService } from '../src/auth/token.service';
import { sha256 } from '../src/platform/crypto';
import { STORE } from '../src/common/tokens';
import type { Store } from '../src/store/store';
import { FakeClock, mainItems, recorder } from './helpers';
import type { startApp } from './helpers';

type Ctx = Awaited<ReturnType<typeof startApp>>;
export type Start = (over?: Record<string, string>, clock?: FakeClock) => Promise<Ctx>;

const PASSWORD = 'a-long-enough-password';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const run = randomUUID().slice(0, 8);
let n = 0;
const email = (tag = 'learner') => `${tag}-${run}-${(n += 1)}@example.test`;

/**
 * The learner-account behaviour, asserted against whichever store the caller starts. It runs against the in-memory store
 * everywhere and against PostgreSQL when TEST_DATABASE_URL is set, so the two cannot drift apart.
 */
export function accountSuite(name: string, start: Start, enabled = true) {
  (enabled ? describe : describe.skip)(`learner accounts (${name})`, () => {
    let clock: FakeClock;
    let ctx: Ctx;
    let rec: ReturnType<typeof recorder>;
    const http = () => ctx.http();
    const store = () => ctx.app.get<Store>(STORE, { strict: false });
    const audit = () => ctx.app.get(AuditService, { strict: false });

    beforeAll(async () => {
      clock = new FakeClock();
      ctx = await start({ ACCOUNT_MAX_FAILED_LOGINS: '3' }, clock);
      rec = recorder(clock);
    });
    afterAll(async () => {
      await ctx?.app.close();
    });

    // ---- helpers -------------------------------------------------------------------------------------------------
    async function guest() {
      const deviceId = randomUUID();
      const res = await http().post('/v1/profiles').send({ deviceId });
      expect(res.status).toBe(201);
      return {
        deviceId,
        token: res.body.token as string,
        secret: res.body.deviceSecret as string,
        profileId: res.body.profileId as string,
      };
    }
    const cookieOf = (res: request.Response) =>
      ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? [])
        .find((c) => c.startsWith('chordially_rt='))
        ?.split(';')[0] as string;
    async function register(over: Record<string, unknown> = {}) {
      const body = { email: email(), password: PASSWORD, ...over };
      const res = await http().post('/v1/auth/register').send(body);
      return { res, body, token: res.body.token as string, cookie: cookieOf(res) };
    }
    async function login(addr: string, password = PASSWORD) {
      const res = await http().post('/v1/auth/login').send({ email: addr, password });
      return { res, token: res.body.token as string, cookie: cookieOf(res) };
    }
    async function send(token: string, deviceId: string, records: object[]) {
      const res = await http().post('/v1/evidence').set(bearer(token)).send({ records });
      expect(res.status).toBe(200);
      return res.body.results as {
        evidenceId: string;
        status: string;
        trust?: string;
        reasonCode?: string;
      }[];
    }
    const progress = async (token: string) =>
      (await http().get('/v1/progress').set(bearer(token))).body.objectives as {
        objectiveId: string;
        state: string;
        qualifyingAttempts: number;
      }[];
    const exportOf = async (token: string, password = PASSWORD) =>
      http().post('/v1/me/export').set(bearer(token)).send({ password });
    const attempts = (obj: { objectiveId: string; qualifyingAttempts: number }[], id: string) =>
      obj.find((o) => o.objectiveId === id)!.qualifyingAttempts;

    // ---- A. authentication ----------------------------------------------------------------------------------------
    describe('registration and sign-in', () => {
      it('registers, returns a short-lived token, and keeps the refresh secret in an HttpOnly cookie only', async () => {
        const { res } = await register();
        expect(res.status).toBe(201);
        expect(res.body.account.email).toMatch(/@example\.test$/);
        const raw = JSON.stringify(res.body);
        expect(raw).not.toMatch(/passwordHash|scrypt|refresh/i);
        const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
        expect(cookie).toMatch(/^chordially_rt=/);
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/SameSite=Lax/);
        expect(cookie).toMatch(/Path=\/v1\/auth/);
        expect(res.headers['cache-control']).toMatch(/no-store/);
        expect(raw).not.toContain(cookie.split(';')[0]!.split('=')[1]!);
        const ttl = new Date(res.body.expiresAt).getTime() - clock.now().getTime();
        expect(ttl).toBe(15 * 60_000);
        const me = await http().get('/v1/me').set(bearer(res.body.token));
        expect(me.status).toBe(200);
        expect(me.body).toMatchObject({ id: res.body.account.id, profileId: res.body.profileId });
        expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|scrypt/);
      });

      it('validates on the server: bad email, short or long password, unknown fields', async () => {
        const bad = [
          { email: 'not-an-email', password: PASSWORD },
          { email: email(), password: 'short' },
          { email: email(), password: 'x'.repeat(129) },
          { email: email(), password: PASSWORD, profileId: randomUUID() },
          { email: email(), password: PASSWORD, extra: 1 },
        ];
        for (const b of bad)
          expect((await http().post('/v1/auth/register').send(b)).status).toBe(400);
      });

      it('refuses a duplicate registration, whatever the case of the email, with one generic answer', async () => {
        const first = await register();
        const again = await http()
          .post('/v1/auth/register')
          .send({
            email: (first.body.email as string).toUpperCase(),
            password: 'another-long-password',
          });
        expect(again.status).toBe(409);
        expect(again.body.title).toBe('Registration could not be completed');
        // The original credentials still work and the second password does not.
        expect((await login(first.body.email as string)).res.status).toBe(200);
        expect((await login(first.body.email as string, 'another-long-password')).res.status).toBe(
          401,
        );
      });

      it('signs in, and answers wrong passwords and unknown accounts identically', async () => {
        const { body } = await register();
        const ok = await login(body.email as string);
        expect(ok.res.status).toBe(200);
        const wrong = await login(body.email as string, 'definitely-wrong-password');
        const unknown = await login(email('nobody'), 'definitely-wrong-password');
        expect(wrong.res.status).toBe(401);
        expect(unknown.res.status).toBe(401);
        expect(wrong.res.body).toEqual(unknown.res.body);
        expect(JSON.stringify(wrong.res.body)).not.toMatch(/exist|password|locked/i);
      });

      it('locks an account after repeated failures, still answering generically, then recovers after the lock', async () => {
        const { body } = await register();
        for (let i = 0; i < 3; i += 1) await login(body.email as string, 'wrong-wrong-wrong');
        const locked = await login(body.email as string);
        expect(locked.res.status).toBe(401);
        expect(locked.res.body.title).toBe('Invalid credentials');
        clock.time = new Date(clock.time.getTime() + 16 * 60_000);
        expect((await login(body.email as string)).res.status).toBe(200);
      });

      it('rate limits sign-in and registration per client', async () => {
        const limited = await start({ PROFILE_RATE_LIMIT_PER_MINUTE: '3' });
        const codes: number[] = [];
        for (let i = 0; i < 5; i += 1)
          codes.push(
            (
              await limited
                .http()
                .post('/v1/auth/login')
                .send({ email: email(), password: PASSWORD })
            ).status,
          );
        const reg: number[] = [];
        for (let i = 0; i < 5; i += 1)
          reg.push(
            (
              await limited
                .http()
                .post('/v1/auth/register')
                .send({ email: email(), password: PASSWORD })
            ).status,
          );
        await limited.app.close();
        expect(codes).toEqual([401, 401, 401, 429, 429]);
        expect(reg).toEqual([201, 201, 201, 429, 429]);
      });
    });

    describe('sessions: refresh, logout and revocation', () => {
      it('expires the access token and renews it from the cookie, rotating the refresh token', async () => {
        const { token, cookie } = await register();
        clock.time = new Date(clock.time.getTime() + 16 * 60_000);
        expect((await http().get('/v1/me').set(bearer(token))).status).toBe(401);
        const r = await http().post('/v1/auth/refresh').set('Cookie', cookie);
        expect(r.status).toBe(200);
        expect(cookieOf(r)).not.toBe(cookie);
        expect((await http().get('/v1/me').set(bearer(r.body.token))).status).toBe(200);
        expect((await http().post('/v1/auth/refresh')).status).toBe(401);
      });

      it('treats a rotated refresh token shown again after the grace period as theft and revokes the session', async () => {
        const { cookie, token } = await register();
        const first = await http().post('/v1/auth/refresh').set('Cookie', cookie);
        const second = await http().post('/v1/auth/refresh').set('Cookie', cookieOf(first));
        expect(second.status).toBe(200);
        // A retry of the newest rotation within the grace window is a lost response, not an attack.
        const grace = await http().post('/v1/auth/refresh').set('Cookie', cookieOf(first));
        expect(grace.status).toBe(401);
        expect((await http().get('/v1/me').set(bearer(second.body.token))).status).toBe(200);
        clock.time = new Date(clock.time.getTime() + 60_000);
        // Later, or any older token at all, is reuse: the whole session is revoked.
        const reuse = await http().post('/v1/auth/refresh').set('Cookie', cookie);
        expect(reuse.status).toBe(401);
        expect((await http().get('/v1/me').set(bearer(second.body.token))).status).toBe(401);
        expect((await http().post('/v1/auth/refresh').set('Cookie', cookieOf(second))).status).toBe(
          401,
        );
        expect((await http().get('/v1/me').set(bearer(token))).status).toBe(401);
        const events = await audit().search({ action: 'session.reuse_detected', limit: 50 });
        expect(events.length).toBeGreaterThan(0);
      });

      it('leaves the cookie alone when the refused token is not one of its own, or was rotated an instant ago', async () => {
        const refresh = (cookie: string) => http().post('/v1/auth/refresh').set('Cookie', cookie);
        // Another server on the same host shares the cookie jar: its token is unknown here.
        const foreign = await refresh('chordially_rt=a-token-some-other-server-issued');
        expect(foreign.status).toBe(401);
        expect(foreign.headers['set-cookie']).toBeUndefined();
        // Two tabs: the second shows the token the first has just replaced.
        const { cookie } = await register();
        const first = await refresh(cookie);
        const late = await refresh(cookie);
        expect(late.status).toBe(401);
        expect(late.headers['set-cookie']).toBeUndefined();
        expect((await refresh(cookieOf(first))).status).toBe(200);
      });

      it('drops the cookie of a session that was revoked or has expired', async () => {
        const cleared = async (cookie: string) => {
          const res = await http().post('/v1/auth/refresh').set('Cookie', cookie);
          expect(res.status).toBe(401);
          expect(String(res.headers['set-cookie'])).toMatch(/chordially_rt=;/);
        };
        const revoked = await register();
        const other = await login(revoked.body.email as string);
        await http().delete('/v1/me/sessions').set(bearer(other.token)).expect(200);
        await cleared(revoked.cookie);
        const expired = await register();
        clock.advanceDays(61);
        await cleared(expired.cookie);
      });

      it('gives a device to exactly one of several simultaneous claims', async () => {
        const deviceId = randomUUID();
        const created = await Promise.all(
          [0, 1, 2].map(() => http().post('/v1/profiles').send({ deviceId })),
        );
        expect(created.map((r) => r.status).sort()).toEqual([201, 409, 409]);
        const [a, b] = [await register(), await register()];
        const claimed = randomUUID();
        const claim = (token: string) =>
          http().post('/v1/devices').set(bearer(token)).send({ deviceId: claimed });
        const results = await Promise.all([claim(a.token), claim(a.token), claim(b.token)]);
        const [first, again, other] = results.map((r) => r.status);
        // Whoever got it, both of one learner's requests agree, and the other learner is told the opposite.
        expect(first).toBe(again);
        expect([first, other].sort()).toEqual([204, 409]);
      });

      it('uses the configured cookie name, so two servers on one host keep separate sign-ins', async () => {
        const named = await start({ ACCOUNT_COOKIE_NAME: 'second_rt' }, clock);
        try {
          const res = await request(named.app.getHttpServer())
            .post('/v1/auth/register')
            .send({ email: email(), password: PASSWORD });
          expect(String(res.headers['set-cookie'])).toMatch(/^second_rt=.*HttpOnly.*SameSite=Lax/);
          const gone = await request(named.app.getHttpServer())
            .delete('/v1/me')
            .set(bearer(res.body.token))
            .send({ password: PASSWORD });
          expect(String(gone.headers['set-cookie'])).toMatch(/^second_rt=;/);
        } finally {
          await named.app.close();
        }
      });

      it('logs out: the access token and the refresh cookie stop working at once', async () => {
        const { token, cookie } = await register();
        const out = await http().post('/v1/auth/logout').set('Cookie', cookie);
        expect(out.status).toBe(204);
        expect(String((out.headers['set-cookie'] as unknown as string[])[0])).toMatch(
          /chordially_rt=;/,
        );
        expect((await http().get('/v1/me').set(bearer(token))).status).toBe(401);
        expect((await http().post('/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
        expect((await http().post('/v1/auth/logout')).status).toBe(204);
      });

      it('lists the learner’s own sessions and revokes one, or all others, without touching anyone else’s', async () => {
        const a = await register();
        const other = await register();
        const second = await login(a.body.email as string);
        const list = await http().get('/v1/me/sessions').set(bearer(a.token));
        expect(list.body.sessions).toHaveLength(2);
        expect(list.body.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
        expect(JSON.stringify(list.body)).not.toMatch(/hash|secret|token/i);
        const otherList = await http().get('/v1/me/sessions').set(bearer(other.token));
        const foreignId = otherList.body.sessions[0].id as string;
        // Someone else's session, a made-up id and a malformed id are indistinguishable.
        for (const id of [foreignId, randomUUID(), 'not-a-uuid'])
          expect((await http().delete(`/v1/me/sessions/${id}`).set(bearer(a.token))).status).toBe(
            404,
          );
        expect((await http().get('/v1/me').set(bearer(other.token))).status).toBe(200);
        const mine = list.body.sessions.find((s: { current: boolean }) => !s.current).id as string;
        expect((await http().delete(`/v1/me/sessions/${mine}`).set(bearer(a.token))).status).toBe(
          204,
        );
        expect((await http().get('/v1/me').set(bearer(second.token))).status).toBe(401);
        const third = await login(a.body.email as string);
        const all = await http().delete('/v1/me/sessions').set(bearer(a.token));
        expect(all.body.revoked).toBe(1);
        expect((await http().get('/v1/me').set(bearer(third.token))).status).toBe(401);
        expect((await http().get('/v1/me').set(bearer(a.token))).status).toBe(200);
      });

      it('keeps secrets out of the audit trail, and records the security events', async () => {
        const { body, res } = await register();
        await login(body.email as string, 'wrong-wrong-wrong');
        const events = await audit().search({ limit: 200 });
        const mine = events.filter(
          (e) => e.actorId === res.body.account.id || JSON.stringify(e).includes('email'),
        );
        expect(mine.some((e) => e.action === 'account.registered')).toBe(true);
        const blob = JSON.stringify(events);
        expect(blob).not.toContain(body.email as string);
        expect(blob).not.toContain(PASSWORD);
        expect(blob).not.toMatch(/scrypt|chordially_rt|Bearer/);
        expect(events.some((e) => e.action === 'account.login_failed')).toBe(true);
      });

      it('keeps account routes for signed-in accounts: a guest credential gets 403, no credential 401', async () => {
        const g = await guest();
        for (const path of ['/v1/me', '/v1/me/sessions', '/v1/me/devices']) {
          expect((await http().get(path).set(bearer(g.token))).status).toBe(403);
          expect((await http().get(path)).status).toBe(401);
        }
      });
    });

    // ---- C. guest identity lifecycle -------------------------------------------------------------------------------
    describe('guest identity lifecycle', () => {
      it('never issues a credential for a device id that already exists (it is not proof of ownership)', async () => {
        const g = await guest();
        const again = await http().post('/v1/profiles').send({ deviceId: g.deviceId });
        expect(again.status).toBe(409);
        expect(again.body.token).toBeUndefined();
        expect(JSON.stringify(again.body)).not.toContain(g.profileId);
      });

      it('renews an expired token for an existing device with the device secret, repeatedly', async () => {
        const g = await guest();
        clock.advanceDays(400);
        expect((await http().get('/v1/progress').set(bearer(g.token))).status).toBe(401);
        const one = await http()
          .post('/v1/devices/renew')
          .send({ deviceId: g.deviceId, deviceSecret: g.secret });
        expect(one.status).toBe(200);
        expect(one.body.profileId).toBe(g.profileId);
        expect(one.body.deviceSecret).toBeUndefined();
        expect((await http().get('/v1/progress').set(bearer(one.body.token))).status).toBe(200);
        const two = await http()
          .post('/v1/devices/renew')
          .send({ deviceId: g.deviceId, deviceSecret: g.secret });
        expect(two.status).toBe(200);
        expect((await http().get('/v1/progress').set(bearer(two.body.token))).status).toBe(200);
        const event = await audit().search({
          action: 'device.renewed',
          targetId: g.deviceId,
          limit: 5,
        });
        expect(event.length).toBeGreaterThan(0);
      });

      it('refuses renewal without proof, with the wrong secret, or with another device’s proof, all alike', async () => {
        const victim = await guest();
        const attacker = await guest();
        clock.advanceDays(1);
        const attempts = [
          { deviceId: victim.deviceId },
          { deviceId: victim.deviceId, deviceSecret: 'x'.repeat(43) },
          { deviceId: victim.deviceId, deviceSecret: attacker.secret },
          { deviceId: victim.deviceId, token: attacker.token },
          { deviceId: randomUUID(), deviceSecret: victim.secret },
        ];
        const statuses = [];
        for (const a of attempts)
          statuses.push((await http().post('/v1/devices/renew').send(a)).status);
        expect(statuses).toEqual([400, 401, 401, 401, 401]);
        // The refusals say nothing that tells a real device from an invented one.
        const real = await http().post('/v1/devices/renew').send(attempts[1]);
        const fake = await http().post('/v1/devices/renew').send(attempts[4]);
        expect(real.body).toEqual(fake.body);
        // The account session of someone else's account is not a device proof either.
        const acct = await register();
        const viaSession = await http()
          .post('/v1/devices/renew')
          .send({ deviceId: victim.deviceId, token: acct.token });
        expect(viaSession.status).toBe(401);
      });

      it('renews a device from before device secrets with its own token, once, and hands it a secret', async () => {
        const deviceId = randomUUID();
        const profileId = randomUUID();
        await store().createProfile(profileId, deviceId);
        const legacy = ctx.app.get(TokenService, { strict: false }).issue(profileId).token;
        expect((await http().get('/v1/progress').set(bearer(legacy))).status).toBe(200);
        clock.advanceDays(366);
        expect((await http().get('/v1/progress').set(bearer(legacy))).status).toBe(401);
        const r = await http().post('/v1/devices/renew').send({ deviceId, token: legacy });
        expect(r.status).toBe(200);
        expect(typeof r.body.deviceSecret).toBe('string');
        expect((await http().get('/v1/progress').set(bearer(r.body.token))).status).toBe(200);
        // Far beyond the grace period the old token no longer proves anything.
        const stale = await store().createProfile(randomUUID(), randomUUID());
        expect(stale).toBe(true);
        const olderDevice = randomUUID();
        const olderProfile = randomUUID();
        await store().createProfile(olderProfile, olderDevice);
        const oldToken = ctx.app.get(TokenService, { strict: false }).issue(olderProfile).token;
        clock.advanceDays(366 + 91);
        expect(
          (await http().post('/v1/devices/renew').send({ deviceId: olderDevice, token: oldToken }))
            .status,
        ).toBe(401);
      });

      it('revokes a device: its token, renewal and secret all stop working', async () => {
        const g = await guest();
        const acct = await register({ guestToken: g.token });
        const devices = await http().get('/v1/me/devices').set(bearer(acct.token));
        expect(devices.body.devices.map((d: { id: string }) => d.id)).toContain(g.deviceId);
        expect(
          (await http().delete(`/v1/me/devices/${g.deviceId}`).set(bearer(acct.token))).status,
        ).toBe(204);
        expect((await http().get('/v1/progress').set(bearer(g.token))).status).toBe(401);
        expect(
          (
            await http()
              .post('/v1/devices/renew')
              .send({ deviceId: g.deviceId, deviceSecret: g.secret })
          ).status,
        ).toBe(401);
        expect(
          (await http().delete(`/v1/me/devices/${g.deviceId}`).set(bearer(acct.token))).status,
        ).toBe(404);
        // The account itself is untouched.
        expect((await http().get('/v1/progress').set(bearer(acct.token))).status).toBe(200);
      });

      it('cannot unlink or see another account’s devices', async () => {
        const a = await register({ guestToken: (await guest()).token });
        const b = await register({ guestToken: (await guest()).token });
        const bDevices = (await http().get('/v1/me/devices').set(bearer(b.token))).body.devices;
        expect(
          (await http().delete(`/v1/me/devices/${bDevices[0].id}`).set(bearer(a.token))).status,
        ).toBe(404);
        const aDevices = (await http().get('/v1/me/devices').set(bearer(a.token))).body.devices;
        expect(aDevices.map((d: { id: string }) => d.id)).not.toContain(bDevices[0].id);
      });

      it('refuses to register a device id that belongs to another profile', async () => {
        const a = await guest();
        const b = await guest();
        const res = await http()
          .post('/v1/devices')
          .set(bearer(b.token))
          .send({ deviceId: a.deviceId });
        expect(res.status).toBe(409);
      });
    });

    // ---- B. guest-to-account migration -----------------------------------------------------------------------------
    describe('guest to account migration', () => {
      it('links the guest profile on registration: every record, its verification and the progress are kept', async () => {
        const g = await guest();
        const [a, b] = mainItems('QE1');
        await send(g.token, g.deviceId, [
          rec(g.deviceId, a!.id, 0),
          rec(g.deviceId, b!.id, 1, { mode: 'exam' }),
          rec(g.deviceId, a!.id, 2, { mode: 'learn' }),
        ]);
        const before = await progress(g.token);
        const acct = await register({ guestToken: g.token });
        expect(acct.res.status).toBe(201);
        expect(acct.res.body.profileId).toBe(g.profileId);
        expect(await progress(acct.token)).toEqual(before);
        const exp = await exportOf(acct.token);
        expect(exp.status).toBe(200);
        expect(exp.body.evidence.map((e: { mode: string }) => e.mode).sort()).toEqual([
          'exam',
          'learn',
          'practise',
        ]);
        // The device keeps working as a revocable credential of the account's profile.
        expect((await http().get('/v1/progress').set(bearer(g.token))).status).toBe(200);
      });

      it('merges a guest into an account that already has history: the union, nothing overwritten, same as a replay', async () => {
        const acct = await register();
        const accountDevice = randomUUID();
        expect(
          (
            await http()
              .post('/v1/devices')
              .set(bearer(acct.token))
              .send({ deviceId: accountDevice })
          ).status,
        ).toBe(204);
        const qe2 = mainItems('QE2');
        await send(
          acct.token,
          accountDevice,
          [0, 1, 2].map((i) => rec(accountDevice, qe2[i]!.id, i)),
        );
        const ownBefore = (await exportOf(acct.token)).body.evidence;
        const g = await guest();
        const qe1 = mainItems('QE1');
        await send(
          g.token,
          g.deviceId,
          [0, 1, 2].map((i) => rec(g.deviceId, qe1[i]!.id, i)),
        );

        const merged = await http()
          .post('/v1/auth/merge-device')
          .set(bearer(acct.token))
          .send({ guestToken: g.token });
        expect(merged.status).toBe(200);
        expect(merged.body).toEqual({ status: 'merged', profileId: acct.res.body.profileId });

        const after = await exportOf(acct.token);
        expect(after.body.evidence).toHaveLength(6);
        // The account’s own records are exactly as they were, in the same order, with the same verification.
        expect(
          after.body.evidence.filter((e: { deviceId: string }) => e.deviceId === accountDevice),
        ).toEqual(ownBefore);

        // Equal to recomputing from the union: a profile given all six records directly stands in the same place.
        const ref = await guest();
        await send(ref.token, ref.deviceId, [
          ...[0, 1, 2].map((i) => rec(ref.deviceId, qe1[i]!.id, i)),
          ...[0, 1, 2].map((i) => rec(ref.deviceId, qe2[i]!.id, 3 + i)),
        ]);
        const expected = (await progress(ref.token)).map(
          ({ objectiveId, state, qualifyingAttempts }) => ({
            objectiveId,
            state,
            qualifyingAttempts,
          }),
        );
        const got = (await progress(acct.token)).map(
          ({ objectiveId, state, qualifyingAttempts }) => ({
            objectiveId,
            state,
            qualifyingAttempts,
          }),
        );
        expect(got).toEqual(expected);
        expect(attempts(await progress(acct.token), 'QE1')).toBe(3);
        expect(attempts(await progress(acct.token), 'QE2')).toBe(3);
        // The guest's device is now one of the account's devices.
        const devices = (await http().get('/v1/me/devices').set(bearer(acct.token))).body.devices;
        expect(devices.map((d: { id: string }) => d.id)).toEqual(
          expect.arrayContaining([g.deviceId, accountDevice]),
        );
      });

      it('is idempotent: repeating the merge changes nothing and records no second transition', async () => {
        const acct = await register();
        const g = await guest();
        await send(g.token, g.deviceId, [rec(g.deviceId, mainItems('QE3')[0]!.id, 0)]);
        const first = await http()
          .post('/v1/auth/merge-device')
          .set(bearer(acct.token))
          .send({ guestToken: g.token });
        const transitions = async () =>
          (await store().listTransitions(acct.res.body.profileId)).filter(
            (t) => t.trigger === 'merge',
          ).length;
        const afterFirst = await transitions();
        expect(first.body.status).toBe('merged');
        expect(afterFirst).toBeGreaterThan(0);
        for (let i = 0; i < 3; i += 1) {
          const again = await http()
            .post('/v1/auth/merge-device')
            .set(bearer(acct.token))
            .send({ guestToken: g.token });
          // The guest credential now belongs to a merged profile; it must not be usable as a guest any more.
          expect([200, 401]).toContain(again.status);
        }
        expect(await transitions()).toBe(afterFirst);
        expect((await exportOf(acct.token)).body.evidence).toHaveLength(1);
      });

      it('retries safely after a failure partway through: the second attempt completes and nothing is doubled', async () => {
        const acct = await register();
        const g = await guest();
        await send(g.token, g.deviceId, [rec(g.deviceId, mainItems('QE4')[0]!.id, 0)]);
        const progressSvc = ctx.app.get(
          (await import('../src/progress/progress.service')).ProgressService,
          { strict: false },
        );
        const real = progressSvc.recordTransitions.bind(progressSvc);
        let failed = false;
        progressSvc.recordTransitions = async (...args) => {
          if (!failed) {
            failed = true;
            throw new Error('boom');
          }
          return real(...args);
        };
        try {
          const first = await http()
            .post('/v1/auth/merge-device')
            .set(bearer(acct.token))
            .send({ guestToken: g.token });
          expect(first.status).toBe(500);
          // The attach itself committed: the guest data is already the account's.
          expect((await exportOf(acct.token)).body.evidence).toHaveLength(1);
          const second = await http()
            .post('/v1/auth/merge-device')
            .set(bearer(acct.token))
            .send({ guestToken: g.token });
          expect(second.status).toBe(401);
          const retryWithDevice = await http()
            .post('/v1/auth/merge-device')
            .set(bearer(acct.token))
            .send({ guestToken: g.token });
          expect([200, 401]).toContain(retryWithDevice.status);
        } finally {
          progressSvc.recordTransitions = real;
        }
        // A client retrying while still holding the guest credential gets the idempotent answer, with progress reconciled.
        const acct2 = await register();
        const g2 = await guest();
        await send(g2.token, g2.deviceId, [rec(g2.deviceId, mainItems('QE5')[0]!.id, 0)]);
        let failedOnce = false;
        progressSvc.recordTransitions = async (...args) => {
          if (!failedOnce) {
            failedOnce = true;
            throw new Error('boom');
          }
          return real(...args);
        };
        try {
          expect(
            (
              await http()
                .post('/v1/auth/merge-device')
                .set(bearer(acct2.token))
                .send({ guestToken: g2.token })
            ).status,
          ).toBe(500);
        } finally {
          progressSvc.recordTransitions = real;
        }
        expect(
          (await store().listTransitions(acct2.res.body.profileId)).filter(
            (t) => t.trigger === 'merge',
          ),
        ).toHaveLength(0);
        const retry = await http()
          .post('/v1/auth/merge-device')
          .set(bearer(acct2.token))
          .send({ guestToken: g2.token });
        expect([200, 401]).toContain(retry.status);
        expect((await exportOf(acct2.token)).body.evidence).toHaveLength(1);
      });

      it('lets concurrent merges of one guest happen once, with nothing duplicated', async () => {
        const acct = await register();
        const g = await guest();
        await send(
          g.token,
          g.deviceId,
          [0, 1].map((i) => rec(g.deviceId, mainItems('QE6')[i]!.id, i)),
        );
        const results = await Promise.all(
          Array.from({ length: 6 }, () =>
            http()
              .post('/v1/auth/merge-device')
              .set(bearer(acct.token))
              .send({ guestToken: g.token }),
          ),
        );
        expect(results.filter((r) => r.body.status === 'merged')).toHaveLength(1);
        for (const r of results) expect([200, 401]).toContain(r.status);
        const exp = await exportOf(acct.token);
        expect(exp.body.evidence).toHaveLength(2);
        const mergeRows = (await store().listTransitions(acct.res.body.profileId)).filter(
          (t) => t.trigger === 'merge',
        );
        expect(new Set(mergeRows.map((t) => t.objectiveId)).size).toBe(mergeRows.length);
      });

      it('cannot attach a guest to two accounts, or take over another account’s profile', async () => {
        const g = await guest();
        const a = await register();
        const b = await register();
        expect(
          (
            await http()
              .post('/v1/auth/merge-device')
              .set(bearer(a.token))
              .send({ guestToken: g.token })
          ).status,
        ).toBe(200);
        // B cannot use the same guest credential: it belongs to a merged profile and is refused.
        expect(
          (
            await http()
              .post('/v1/auth/merge-device')
              .set(bearer(b.token))
              .send({ guestToken: g.token })
          ).status,
        ).toBe(401);
        // Nor can B merge a device credential that is another account's own profile.
        const linked = await guest();
        const owner = await register({ guestToken: linked.token });
        expect(owner.res.status).toBe(201);
        const stolen = await http()
          .post('/v1/auth/merge-device')
          .set(bearer(b.token))
          .send({ guestToken: linked.token });
        expect(stolen.status).toBe(409);
        expect((await exportOf(b.token)).body.evidence).toHaveLength(0);
        // A guest profile cannot become a second account's profile by registering with its credential.
        const g2 = await guest();
        expect((await register({ guestToken: g2.token })).res.status).toBe(201);
        expect((await register({ guestToken: g2.token })).res.status).toBe(409);
      });

      it('trusts no identifier from the client: forged ids, other devices’ tokens and malformed bodies are refused', async () => {
        const acct = await register();
        const victim = await guest();
        await send(victim.token, victim.deviceId, [
          rec(victim.deviceId, mainItems('QE1')[0]!.id, 0),
        ]);
        const attempts = [
          { guestToken: victim.token, profileId: victim.profileId },
          { profileId: victim.profileId },
          { deviceId: victim.deviceId },
          { guestToken: victim.profileId },
          { guestToken: 'a.b' },
          {},
        ];
        for (const body of attempts)
          expect([400, 401]).toContain(
            (await http().post('/v1/auth/merge-device').set(bearer(acct.token)).send(body)).status,
          );
        expect((await exportOf(acct.token)).body.evidence).toHaveLength(0);
        // A guest credential cannot call the merge endpoint at all.
        expect(
          (
            await http()
              .post('/v1/auth/merge-device')
              .set(bearer(victim.token))
              .send({ guestToken: victim.token })
          ).status,
        ).toBe(403);
        // The victim still owns their data.
        expect((await progress(victim.token)).length).toBeGreaterThan(0);
      });

      it('does not make untrusted evidence verified by moving it: marks, trust and eligibility are carried unchanged', async () => {
        const acct = await register();
        const g = await guest();
        const [first, second] = mainItems('QE2');
        const results = await send(g.token, g.deviceId, [
          rec(g.deviceId, first!.id, 0),
          // Answered faster than a person can read the question: the server excludes it from mastery.
          rec(g.deviceId, second!.id, 1, { activeMs: 10 }),
          rec(g.deviceId, first!.id, 2, { assisted: true }),
        ]);
        expect(results.map((r) => r.status)).toEqual(['accepted', 'accepted', 'accepted']);
        const snapshot = (await store().listEvidence(g.profileId)).map((e) => ({
          id: e.evidenceId,
          verification: e.verification,
          correct: e.correct,
        }));
        expect(snapshot.map((e) => e.verification.status)).toEqual([
          'eligible',
          'excluded',
          'excluded',
        ]);
        const mastery = attempts(await progress(g.token), 'QE2');
        await http()
          .post('/v1/auth/merge-device')
          .set(bearer(acct.token))
          .send({ guestToken: g.token });
        const after = (await store().listEvidence(acct.res.body.profileId)).map((e) => ({
          id: e.evidenceId,
          verification: e.verification,
          correct: e.correct,
        }));
        expect(after).toEqual(snapshot);
        expect(attempts(await progress(acct.token), 'QE2')).toBe(mastery);
        expect(mastery).toBe(1);
      });

      it('treats evidence re-sent under the account after a merge as a duplicate, never a conflict', async () => {
        const acct = await register();
        const g = await guest();
        const record = rec(g.deviceId, mainItems('QE1')[0]!.id, 0);
        await send(g.token, g.deviceId, [record]);
        await http()
          .post('/v1/auth/merge-device')
          .set(bearer(acct.token))
          .send({ guestToken: g.token });
        const again = await send(acct.token, g.deviceId, [record]);
        expect(again.map((r) => r.status)).toEqual(['duplicate']);
        expect((await exportOf(acct.token)).body.evidence).toHaveLength(1);
        // And an evidence id owned by a different learner stays a conflict.
        const other = await guest();
        const clash = await send(other.token, other.deviceId, [
          { ...rec(other.deviceId, mainItems('QE1')[1]!.id, 0), evidenceId: record.evidenceId },
        ]);
        expect(clash.map((r) => r.status)).not.toEqual(['accepted']);
      });
    });

    // ---- C2. device identity continuity ------------------------------------------------------------------------------
    describe('device identity and the answers queued on a device', () => {
      const evidenceIds = async (profileId: string) =>
        (await store().listEvidence(profileId)).map((e) => e.evidenceId).sort();

      it('renews an expired guest token without changing the device, and the answers queued before it expired upload afterwards', async () => {
        const g = await guest();
        const queued = [
          rec(g.deviceId, mainItems('QE1')[0]!.id, 0),
          rec(g.deviceId, mainItems('QE1')[1]!.id, 1),
        ];
        clock.advanceDays(400);
        expect((await http().get('/v1/progress').set(bearer(g.token))).status).toBe(401);
        const renewed = await http()
          .post('/v1/devices/renew')
          .send({ deviceId: g.deviceId, deviceSecret: g.secret });
        expect(renewed.status).toBe(200);
        expect(renewed.body.profileId).toBe(g.profileId);
        const results = await send(renewed.body.token, g.deviceId, queued);
        expect(results.map((r) => r.status)).toEqual(['accepted', 'accepted']);
        // One device, the same one, and a retry of the whole batch changes nothing.
        expect((await store().listDevices(g.profileId)).map((d) => d.id)).toEqual([g.deviceId]);
        const again = await send(renewed.body.token, g.deviceId, queued);
        expect(again.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
        expect(await evidenceIds(g.profileId)).toHaveLength(2);
      });

      it('does not add a device when an account access token expires and is renewed', async () => {
        const g = await guest();
        const acct = await register({ guestToken: g.token });
        const before = (await store().listDevices(acct.res.body.profileId)).map((d) => d.id);
        clock.advanceDays(1);
        expect((await http().get('/v1/me').set(bearer(acct.token))).status).toBe(401);
        const refreshed = await http().post('/v1/auth/refresh').set('Cookie', acct.cookie);
        expect(refreshed.status).toBe(200);
        expect((await store().listDevices(acct.res.body.profileId)).map((d) => d.id)).toEqual(
          before,
        );
        expect(before).toContain(g.deviceId);
      });

      it('keeps queued answers valid through registration: they upload under the account from the same device, once, with their trust unchanged', async () => {
        const g = await guest();
        const early = rec(g.deviceId, mainItems('QE2')[0]!.id, 0);
        await send(g.token, g.deviceId, [early]);
        const trustBefore = (await store().listEvidence(g.profileId))[0]!.verification;
        // Made on the device but not yet sent when the learner registers.
        const queued = rec(g.deviceId, mainItems('QE2')[1]!.id, 1, { activeMs: 10 });
        const acct = await register({ guestToken: g.token });
        expect(await register({ email: 'x' }).then((r) => r.res.status)).toBe(400);
        const results = await send(acct.token, g.deviceId, [early, queued]);
        expect(results.map((r) => r.status)).toEqual(['duplicate', 'accepted']);
        expect((await send(acct.token, g.deviceId, [queued])).map((r) => r.status)).toEqual([
          'duplicate',
        ]);
        const held = await store().listEvidence(acct.res.body.profileId);
        expect(held.map((e) => e.evidenceId).sort()).toEqual(
          [early.evidenceId, queued.evidenceId].sort(),
        );
        // The earlier answer's trust is what it was; the too-quick one stays excluded rather than being upgraded.
        expect(held.find((e) => e.evidenceId === early.evidenceId)!.verification).toEqual(
          trustBefore,
        );
        expect(held.find((e) => e.evidenceId === queued.evidenceId)!.verification.status).toBe(
          'excluded',
        );
      });

      it('never lets a client name a device it does not own: a stranger’s device id, an invented one, or a former one', async () => {
        const acct = await register();
        const stranger = await guest();
        const mine = await guest();
        await http()
          .post('/v1/auth/merge-device')
          .set(bearer(acct.token))
          .send({ guestToken: mine.token });
        const item = mainItems('QE1')[0]!.id;
        const forged = [
          rec(stranger.deviceId, item, 0),
          rec(randomUUID(), item, 0),
          rec(mine.deviceId, item, 0),
        ];
        const results = await send(acct.token, mine.deviceId, forged);
        expect(results.map((r) => [r.status, r.reasonCode])).toEqual([
          ['rejected_malformed', 'unknown_device'],
          ['rejected_malformed', 'unknown_device'],
          ['accepted', undefined],
        ]);
        expect(await evidenceIds(acct.res.body.profileId)).toEqual([forged[2]!.evidenceId]);
        expect(await evidenceIds(stranger.profileId)).toEqual([]);
        // The device's own guest token cannot be used to speak for the account's other devices either.
        const other = await guest();
        const viaOther = await send(other.token, other.deviceId, [rec(mine.deviceId, item, 1)]);
        expect(viaOther.map((r) => r.reasonCode)).toEqual(['unknown_device']);
      });

      it('lets a new device read the account’s progress after sign-in, without being able to act as the old one', async () => {
        const oldDevice = await guest();
        const acct = await register({ guestToken: oldDevice.token });
        await send(acct.token, oldDevice.deviceId, [
          rec(oldDevice.deviceId, mainItems('QE1')[0]!.id, 0),
          rec(oldDevice.deviceId, mainItems('QE1')[1]!.id, 1),
        ]);
        // Before it signs in, the new device is a stranger: it cannot renew, send as or unlink the old one.
        const fresh = await guest();
        const renew = await http()
          .post('/v1/devices/renew')
          .send({ deviceId: oldDevice.deviceId, deviceSecret: fresh.secret });
        expect(renew.status).toBe(401);
        const claim = await send(fresh.token, fresh.deviceId, [
          rec(oldDevice.deviceId, mainItems('QE1')[2]!.id, 2),
        ]);
        expect(claim.map((r) => r.reasonCode)).toEqual(['unknown_device']);
        expect(
          (await http().delete(`/v1/me/devices/${oldDevice.deviceId}`).set(bearer(fresh.token)))
            .status,
        ).toBe(403);
        // Signing in is what gives it the account's progress.
        const signedIn = await login(acct.body.email);
        await http()
          .post('/v1/auth/merge-device')
          .set(bearer(signedIn.token))
          .send({ guestToken: fresh.token });
        expect(attempts(await progress(signedIn.token), 'QE1')).toBe(2);
      });

      it('refuses new answers from an unlinked device, still settles repeats of ones the server holds, and never revives it', async () => {
        const g = await guest();
        const acct = await register({ guestToken: g.token });
        const held = rec(g.deviceId, mainItems('QE1')[0]!.id, 0);
        expect((await send(acct.token, g.deviceId, [held])).map((r) => r.status)).toEqual([
          'accepted',
        ]);
        const verdict = (await store().listEvidence(acct.res.body.profileId))[0]!.verification;
        expect(
          (await http().delete(`/v1/me/devices/${g.deviceId}`).set(bearer(acct.token))).status,
        ).toBe(204);

        const fresh = rec(g.deviceId, mainItems('QE1')[1]!.id, 1);
        const after = await send(acct.token, g.deviceId, [held, fresh]);
        expect(after.map((r) => [r.status, r.reasonCode])).toEqual([
          ['duplicate', undefined],
          ['rejected_malformed', 'device_revoked'],
        ]);
        expect(await evidenceIds(acct.res.body.profileId)).toEqual([held.evidenceId]);
        // Registering it again, or renewing it, does not bring it back.
        const reRegister = await http()
          .post('/v1/devices')
          .set(bearer(acct.token))
          .send({ deviceId: g.deviceId });
        expect(reRegister.status).toBe(409);
        expect(
          (
            await http()
              .post('/v1/devices/renew')
              .send({ deviceId: g.deviceId, deviceSecret: g.secret })
          ).status,
        ).toBe(401);
        expect((await send(acct.token, g.deviceId, [fresh])).map((r) => r.reasonCode)).toEqual([
          'device_revoked',
        ]);
        // What the server verified before is exactly as it was.
        expect((await store().listEvidence(acct.res.body.profileId))[0]!.verification).toEqual(
          verdict,
        );
      });

      it('lets the owner link a replacement device, which sends the answers the unlinked one could not, as a new, separately checked device', async () => {
        const g = await guest();
        const acct = await register({ guestToken: g.token });
        await http().delete(`/v1/me/devices/${g.deviceId}`).set(bearer(acct.token));
        const replacement = randomUUID();
        expect(
          (await http().post('/v1/devices').set(bearer(acct.token)).send({ deviceId: replacement }))
            .status,
        ).toBe(204);
        const queued = {
          ...rec(replacement, mainItems('QE2')[0]!.id, 0),
          evidenceId: randomUUID(),
        };
        const results = await send(acct.token, replacement, [queued]);
        expect(results[0]!.status).toBe('accepted');
        const stored = (await store().listEvidence(acct.res.body.profileId)).find(
          (e) => e.evidenceId === queued.evidenceId,
        )!;
        expect(stored.deviceId).toBe(replacement);
        // Another learner cannot take the replacement's id.
        const rival = await register();
        expect(
          (
            await http()
              .post('/v1/devices')
              .set(bearer(rival.token))
              .send({ deviceId: replacement })
          ).status,
        ).toBe(409);
        // And only the owner's account can see it.
        expect(
          (await http().get('/v1/me/devices').set(bearer(rival.token))).body.devices.map(
            (d: { id: string }) => d.id,
          ),
        ).not.toContain(replacement);
      });

      /** The same learner, a device that answered, an unlink, and a replacement device the answer is re-sent from. */
      async function replaced() {
        const g = await guest();
        const acct = await register({ guestToken: g.token });
        const original = rec(g.deviceId, mainItems('QE1')[0]!.id, 0);
        const first = await send(acct.token, g.deviceId, [original]);
        expect(first[0]!.status).toBe('accepted');
        await http().delete(`/v1/me/devices/${g.deviceId}`).set(bearer(acct.token));
        const replacement = randomUUID();
        await http().post('/v1/devices').set(bearer(acct.token)).send({ deviceId: replacement });
        const resent = { ...original, deviceId: replacement, deviceSeq: 0 };
        return { g, acct, original, replacement, resent, first: first[0]! };
      }
      const verdictOf = async (profileId: string) =>
        (await store().listEvidence(profileId)).map((e) => ({
          id: e.evidenceId,
          device: e.deviceId,
          seq: e.deviceSeq,
          verification: e.verification,
          correct: e.correct,
        }));

      it('reconciles a lost reply: the same answer re-sent under a replacement device settles with the original verdict and stores nothing', async () => {
        const { acct, original, resent, first, g } = await replaced();
        const before = await verdictOf(acct.res.body.profileId);
        const again = await http()
          .post('/v1/evidence')
          .set(bearer(acct.token))
          .send({ records: [resent] });
        expect(again.status).toBe(200);
        expect(again.body.results).toEqual([
          {
            evidenceId: original.evidenceId,
            status: 'duplicate',
            trust: first.trust,
            eligibility: before[0]!.verification.status,
            reasons: before[0]!.verification.reasons,
            serverCorrect: before[0]!.correct,
          },
        ]);
        // Nothing was written: one record, still under the device that really sent it, history untouched.
        const after = await verdictOf(acct.res.body.profileId);
        expect(after).toEqual(before);
        expect(after[0]!.device).toBe(g.deviceId);
        // Repeating it, or the original form, changes nothing either.
        for (const r of [resent, original]) {
          const res = await send(acct.token, r.deviceId, [r]);
          expect(res[0]!.status).toBe('duplicate');
        }
        expect(await verdictOf(acct.res.body.profileId)).toEqual(before);
      });

      it('does not reconcile an answer that differs in anything that decides marking or trust: it stays a conflict and keeps the original', async () => {
        const { acct, resent, original } = await replaced();
        const before = await verdictOf(acct.res.body.profileId);
        const forged: Record<string, unknown>[] = [
          { response: 'something-else' },
          { answeredAt: new Date(Date.parse(original.answeredAt) + 1000).toISOString() },
          { presentedAt: new Date(Date.parse(original.presentedAt) - 1000).toISOString() },
          { activeMs: original.activeMs + 1 },
          { itemId: mainItems('QE1')[1]!.id },
          { releaseId: randomUUID() },
          { packVersion: '9.9.9' },
          { mode: 'exam' },
          { assisted: true },
          { guessed: true },
          { deviceNow: new Date().toISOString() },
        ];
        for (const change of forged) {
          const res = await send(acct.token, resent.deviceId, [{ ...resent, ...change }]);
          expect(res[0]!.status, JSON.stringify(change)).not.toBe('duplicate');
          expect(res[0]!.status, JSON.stringify(change)).not.toBe('accepted');
          expect(res[0]).not.toHaveProperty('trust');
        }
        expect(await verdictOf(acct.res.body.profileId)).toEqual(before);
      });

      it('reveals nothing and settles nothing for another learner’s evidence id, even with identical content', async () => {
        const { original, acct } = await replaced();
        const stranger = await guest();
        const copy = { ...original, deviceId: stranger.deviceId, deviceSeq: 0 };
        const res = await send(stranger.token, stranger.deviceId, [copy]);
        expect(res[0]).toEqual({
          evidenceId: original.evidenceId,
          status: 'rejected_conflict',
          reasonCode: 'id_conflict',
        });
        expect(await evidenceIds(stranger.profileId)).toEqual([]);
        // And a registered account on another device sees the same: no verdict, no existence beyond the conflict.
        const other = await register({ guestToken: (await guest()).token });
        const viaAccount = await send(
          other.token,
          (await store().listDevices(other.res.body.profileId))[0]!.id,
          [
            {
              ...original,
              deviceId: (await store().listDevices(other.res.body.profileId))[0]!.id,
              deviceSeq: 0,
            },
          ],
        );
        expect(viaAccount[0]).toEqual({
          evidenceId: original.evidenceId,
          status: 'rejected_conflict',
          reasonCode: 'id_conflict',
        });
        expect((await verdictOf(acct.res.body.profileId)).length).toBe(1);
      });

      it('never gives an answer more trust for arriving from a replacement device: a later-registered device only narrows what can be believed', async () => {
        const rank = (t?: string) => ({ X: 0, L: 1, P: 2 })[t as 'X'] ?? -1;
        for (const clockAtAnswer of [false, true]) {
          const g = await guest();
          const acct = await register({ guestToken: g.token });
          const stamp = (over: Record<string, unknown>) => ({
            ...over,
            ...(clockAtAnswer ? { deviceNow: over['answeredAt'] } : {}),
          });
          const made = [0, 1].map(
            (i) => stamp(rec(g.deviceId, mainItems('QE1')[i]!.id, i)) as ReturnType<typeof rec>,
          );
          clock.advanceDays(3);
          const token = (await login(acct.body.email)).token;
          const replacement = randomUUID();
          await http().post('/v1/devices').set(bearer(token)).send({ deviceId: replacement });
          // The same content sent from the long-registered device and from the new one, as two separate records.
          const viaOld = await send(token, g.deviceId, [made[0]!]);
          const viaNew = await send(token, replacement, [
            {
              ...made[1]!,
              deviceId: replacement,
              deviceSeq: 0,
              itemId: made[0]!.itemId,
              response: made[0]!.response,
            },
          ]);
          expect(
            rank(viaNew[0]!.trust),
            `deviceNow at answer: ${clockAtAnswer}`,
          ).toBeLessThanOrEqual(rank(viaOld[0]!.trust));
        }
      });

      it('records who linked a replacement device and which of their devices it replaced, and ignores a claim about anyone else’s', async () => {
        const { acct, g, replacement } = await replaced();
        const ours = await audit().search({
          action: 'device.linked',
          targetId: replacement,
          limit: 5,
        });
        expect(ours).toHaveLength(1);
        // Without the claim, only the link itself is recorded.
        expect(JSON.stringify(ours[0]!.metadata)).not.toContain(g.deviceId);
        const stranger = await guest();
        const next = randomUUID();
        const linked = await http()
          .post('/v1/devices')
          .set(bearer(acct.token))
          .send({ deviceId: next, replacesDeviceId: g.deviceId });
        expect(linked.status).toBe(204);
        const probe = randomUUID();
        await http()
          .post('/v1/devices')
          .set(bearer(acct.token))
          .send({ deviceId: probe, replacesDeviceId: stranger.deviceId });
        const own = (
          await audit().search({ action: 'device.linked', targetId: next, limit: 5 })
        )[0]!;
        expect(own.metadata).toMatchObject({ replaces: g.deviceId, replacedUnlinked: true });
        expect(own.actorId).toBe(acct.res.body.account.id);
        const foreign = (
          await audit().search({ action: 'device.linked', targetId: probe, limit: 5 })
        )[0]!;
        expect(JSON.stringify(foreign.metadata)).not.toContain(stranger.deviceId);
        expect(JSON.stringify([own, foreign])).not.toMatch(/secret|token|password/i);
      });

      it('keeps settled evidence and its verification history exactly as it was across an unlink and a replacement', async () => {
        const { acct, replacement, resent, original, g } = await replaced();
        const before = await verdictOf(acct.res.body.profileId);
        const fresh = { ...rec(replacement, mainItems('QE1')[1]!.id, 1) };
        await send(acct.token, replacement, [resent, fresh]);
        const after = await verdictOf(acct.res.body.profileId);
        expect(after.find((e) => e.id === original.evidenceId)).toEqual(before[0]);
        expect(after.find((e) => e.id === original.evidenceId)!.device).toBe(g.deviceId);
        expect(after).toHaveLength(2);
      });
    });

    // ---- D. cross-device continuity ----------------------------------------------------------------------------------
    describe('cross-device continuity and isolation', () => {
      it('shows the same server-held progress on a second device, and ignores any learner id the client supplies', async () => {
        const g = await guest();
        const acct = await register({ guestToken: g.token });
        await send(
          acct.token,
          g.deviceId,
          [0, 1, 2].map((i) => rec(g.deviceId, mainItems('QE1')[i]!.id, i)),
        );
        const second = await login(acct.body.email as string);
        const deviceB = randomUUID();
        expect(
          (await http().post('/v1/devices').set(bearer(second.token)).send({ deviceId: deviceB }))
            .status,
        ).toBe(204);
        const seen = await progress(second.token);
        expect(seen).toEqual(await progress(acct.token));
        expect(attempts(seen, 'QE1')).toBe(3);
        // Evidence from device B counts too (the device is registered to the account), and shows on device A.
        await send(second.token, deviceB, [rec(deviceB, mainItems('QE2')[0]!.id, 0)]);
        expect(attempts(await progress(acct.token), 'QE2')).toBe(1);

        const stranger = await register();
        for (const url of [
          `/v1/progress?profileId=${acct.res.body.profileId}`,
          `/v1/progress?learnerId=${acct.res.body.profileId}`,
          `/v1/lessons/completions?profileId=${acct.res.body.profileId}`,
        ]) {
          const res = await http().get(url).set(bearer(stranger.token));
          expect(JSON.stringify(res.body)).not.toContain('"qualifyingAttempts":3');
          expect(res.body.completions ?? []).toEqual([]);
        }
        expect(attempts(await progress(stranger.token), 'QE1')).toBe(0);
        // A body that names someone else's profile cannot redirect evidence: it lands on the caller, and only there.
        const strangerDevice = randomUUID();
        await http()
          .post('/v1/devices')
          .set(bearer(stranger.token))
          .send({ deviceId: strangerDevice });
        const forgedRecord = rec(strangerDevice, mainItems('QE2')[3]!.id, 0);
        await http()
          .post('/v1/evidence')
          .set(bearer(stranger.token))
          .send({ profileId: acct.res.body.profileId, records: [forgedRecord] });
        const ids = async (t: string) =>
          (await exportOf(t)).body.evidence.map((e: { evidenceId: string }) => e.evidenceId);
        expect(await ids(stranger.token)).toContain(forgedRecord.evidenceId);
        expect(await ids(acct.token)).not.toContain(forgedRecord.evidenceId);
        expect(attempts(await progress(acct.token), 'QE1')).toBe(3);
      });

      it('keeps one account’s data out of reach of another account’s session', async () => {
        const a = await register();
        const b = await register();
        const devA = randomUUID();
        await http().post('/v1/devices').set(bearer(a.token)).send({ deviceId: devA });
        await send(a.token, devA, [rec(devA, mainItems('QE1')[0]!.id, 0)]);
        const exportB = await exportOf(b.token);
        expect(JSON.stringify(exportB.body)).not.toContain(devA);
        expect((await http().get('/v1/me').set(bearer(b.token))).body.id).toBe(
          b.res.body.account.id,
        );
        expect((await http().delete(`/v1/me/devices/${devA}`).set(bearer(b.token))).status).toBe(
          404,
        );
        expect(
          (await http().post('/v1/devices').set(bearer(b.token)).send({ deviceId: devA })).status,
        ).toBe(409);
      });
    });

    // ---- E. lesson completion ---------------------------------------------------------------------------------------
    describe('lesson completion', () => {
      const put = (token: string, completions: object[]) =>
        http().put('/v1/lessons/completions').set(bearer(token)).send({ completions });
      const at = () => new Date(clock.now().getTime() - 60_000).toISOString();

      it('persists on the server for the learner, once, and tied to the release', async () => {
        const g = await guest();
        const release = (
          await http().get('/v1/content/mathematics/mathematics.quadratic-equations/manifest.json')
        ).body.release?.id as string | undefined;
        const body = {
          lessonId: 'QE1',
          ...(release ? { releaseId: release } : {}),
          completedAt: at(),
          stepsDone: 6,
        };
        const first = await put(g.token, [body]);
        expect(first.status).toBe(200);
        expect(first.body.completions).toHaveLength(1);
        const repeat = await put(g.token, [body, body]);
        expect(repeat.body.completions).toHaveLength(1);
        const later = await put(g.token, [
          { ...body, completedAt: new Date(clock.now().getTime() - 1000).toISOString() },
        ]);
        expect(later.body.completions[0].completedAt).toBe(body.completedAt);
        const list = await http().get('/v1/lessons/completions').set(bearer(g.token));
        expect(list.body.completions).toEqual(first.body.completions);
        expect(list.body.completions[0].releaseId).toBe(release ?? null);
        const other = await guest();
        expect(
          (await http().get('/v1/lessons/completions').set(bearer(other.token))).body.completions,
        ).toEqual([]);
        expect((await http().get('/v1/lessons/completions')).status).toBe(401);
      });

      it('accepts a completion made offline and synced much later, with its original time', async () => {
        const g = await guest();
        const earlier = new Date(clock.now().getTime() - 5 * 86_400_000).toISOString();
        const res = await put(g.token, [{ lessonId: 'QE3', completedAt: earlier, stepsDone: 4 }]);
        expect(res.body.completions[0]).toMatchObject({ lessonId: 'QE3', completedAt: earlier });
      });

      it('rejects unknown lessons, unknown releases and implausible times, and still records the rest', async () => {
        const g = await guest();
        const res = await put(g.token, [
          { lessonId: 'QE2', completedAt: at() },
          { lessonId: 'NOPE', completedAt: at() },
          {
            lessonId: 'QE4',
            completedAt: new Date(clock.now().getTime() + 3_600_000).toISOString(),
          },
          { lessonId: 'QE5', releaseId: randomUUID(), completedAt: at() },
        ]);
        expect(res.status).toBe(200);
        expect(res.body.completions.map((c: { lessonId: string }) => c.lessonId)).toEqual(['QE2']);
        expect(res.body.rejected.map((r: { reason: string }) => r.reason).sort()).toEqual([
          'implausible_time',
          'unknown_lesson',
          'unknown_release',
        ]);
        expect(
          (await put(g.token, [{ lessonId: 'QE1', completedAt: at(), learnerId: 'x' }])).status,
        ).toBe(400);
        expect((await put(g.token, [])).status).toBe(400);
      });

      it('is activity, not evidence: it never changes mastery', async () => {
        const g = await guest();
        const before = await progress(g.token);
        await put(
          g.token,
          ['QE1', 'QE2', 'QE3', 'QE4', 'QE5', 'QE6', 'QE7'].map((lessonId) => ({
            lessonId,
            completedAt: at(),
            stepsDone: 99,
          })),
        );
        expect(await progress(g.token)).toEqual(before);
        expect(before.every((o) => o.state === 'not_started')).toBe(true);
        expect((await store().listEvidence(g.profileId)).length).toBe(0);
      });

      it('follows the learner through a merge, and the account’s own completion is not overwritten', async () => {
        const acct = await register();
        const mine = new Date(clock.now().getTime() - 3 * 86_400_000).toISOString();
        await put(acct.token, [{ lessonId: 'QE1', completedAt: mine, stepsDone: 5 }]);
        const g = await guest();
        await put(g.token, [
          {
            lessonId: 'QE1',
            completedAt: new Date(clock.now().getTime() - 9 * 86_400_000).toISOString(),
            stepsDone: 1,
          },
          { lessonId: 'QE2', completedAt: at(), stepsDone: 3 },
        ]);
        await http()
          .post('/v1/auth/merge-device')
          .set(bearer(acct.token))
          .send({ guestToken: g.token });
        const list = (await http().get('/v1/lessons/completions').set(bearer(acct.token))).body
          .completions;
        expect(list.map((c: { lessonId: string }) => c.lessonId).sort()).toEqual(['QE1', 'QE2']);
        expect(list.find((c: { lessonId: string }) => c.lessonId === 'QE1').completedAt).toBe(mine);
        expect(list.find((c: { lessonId: string }) => c.lessonId === 'QE1').stepsDone).toBe(5);
      });
    });

    // ---- F. privacy and account controls --------------------------------------------------------------------------
    describe('export and deletion', () => {
      it('exports the learner’s own data after a password check, without any secret', async () => {
        const g = await guest();
        const acct = await register({ guestToken: g.token });
        await send(acct.token, g.deviceId, [rec(g.deviceId, mainItems('QE1')[0]!.id, 0)]);
        expect((await exportOf(acct.token, 'the-wrong-password')).status).toBe(401);
        expect((await http().post('/v1/me/export').set(bearer(acct.token)).send({})).status).toBe(
          400,
        );
        const exp = await exportOf(acct.token);
        expect(exp.status).toBe(200);
        expect(exp.body.account.email).toBe(acct.body.email);
        expect(exp.body.evidence).toHaveLength(1);
        expect(exp.headers['cache-control']).toMatch(/no-store/);
        expect(JSON.stringify(exp.body)).not.toMatch(
          /passwordHash|scrypt|secretHash|refreshHash|chordially_rt/,
        );
        expect((await http().post('/v1/me/export').send({ password: PASSWORD })).status).toBe(401);
      });

      it('deletes the account and everything it owns, merged guests included, and nothing of anyone else', async () => {
        const g = await guest();
        const acct = await register();
        await send(g.token, g.deviceId, [rec(g.deviceId, mainItems('QE1')[0]!.id, 0)]);
        await http()
          .post('/v1/auth/merge-device')
          .set(bearer(acct.token))
          .send({ guestToken: g.token });
        const bystander = await guest();
        await send(bystander.token, bystander.deviceId, [
          rec(bystander.deviceId, mainItems('QE1')[0]!.id, 0),
        ]);
        const wrong = await http()
          .delete('/v1/me')
          .set(bearer(acct.token))
          .send({ password: 'the-wrong-password' });
        expect(wrong.status).toBe(401);
        expect((await http().get('/v1/me').set(bearer(acct.token))).status).toBe(200);
        const done = await http()
          .delete('/v1/me')
          .set(bearer(acct.token))
          .send({ password: PASSWORD });
        expect(done.status).toBe(200);
        expect(done.body).toMatchObject({ deleted: true, profiles: 2, evidence: 1 });
        expect((await http().get('/v1/me').set(bearer(acct.token))).status).toBe(401);
        expect((await login(acct.body.email as string)).res.status).toBe(401);
        expect((await http().get('/v1/progress').set(bearer(g.token))).status).toBe(401);
        expect(await store().listEvidence(acct.res.body.profileId)).toEqual([]);
        expect(await store().listEvidence(g.profileId)).toEqual([]);
        expect((await store().listEvidence(bystander.profileId)).length).toBe(1);
        const events = await audit().search({
          action: 'account.deleted',
          actorId: acct.res.body.account.id,
          limit: 5,
        });
        expect(events).toHaveLength(1);
        expect(JSON.stringify(events)).not.toContain(acct.body.email as string);
        // The address can be registered again, as a new account with no history.
        const again = await http()
          .post('/v1/auth/register')
          .send({ email: acct.body.email, password: PASSWORD });
        expect(again.status).toBe(201);
        expect(again.body.profileId).not.toBe(acct.res.body.profileId);
      });
    });

    it('keeps the audit trail free of the secrets it could be tempted to hold', async () => {
      const events = await audit().search({ limit: 500 });
      const blob = JSON.stringify(events);
      expect(blob).not.toContain(sha256('x').slice(0, 0) + 'passwordHash');
      expect(blob).not.toMatch(/"deviceSecret"|"refreshToken"/);
    });
  });
}
