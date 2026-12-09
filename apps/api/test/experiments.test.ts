import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assign, EXPERIMENTS } from '../src/experiments/experiments';
import { entitlementsFor } from '../src/entitlements/entitlements';
import { ADMIN, staffKit } from './staff-kit';
import { FakeClock, newProfile, startApp } from './helpers';

const exp = EXPERIMENTS[0]!;

describe('experiment assignment', () => {
  it('is deterministic per profile and experiment', () => {
    expect(assign(exp, 'p1')).toBe(assign(exp, 'p1'));
  });
  it('spreads profiles across variants in proportion to their weights', () => {
    const counts = new Map<string, number>();
    for (let i = 0; i < 4000; i += 1)
      counts.set(assign(exp, `profile-${i}`), (counts.get(assign(exp, `profile-${i}`)) ?? 0) + 1);
    for (const v of exp.variants)
      expect(Math.abs((counts.get(v.name) ?? 0) / 4000 - 0.5)).toBeLessThan(0.05);
  });
  it('honours unequal weights and is independent across experiments', () => {
    const skew = {
      key: 'skew',
      variants: [
        { name: 'a', weight: 90 },
        { name: 'b', weight: 10 },
      ],
    };
    let a = 0;
    for (let i = 0; i < 4000; i += 1) if (assign(skew, `p${i}`) === 'a') a += 1;
    expect(Math.abs(a / 4000 - 0.9)).toBeLessThan(0.03);
    const same = Array.from(
      { length: 200 },
      (_, i) => assign(exp, `p${i}`) === assign({ ...exp, key: 'other' }, `p${i}`),
    ).filter(Boolean).length;
    expect(same).toBeLessThan(160);
  });
});

describe('entitlements', () => {
  it('every profile holds the single free entitlement', () => {
    expect(entitlementsFor('anyone')).toEqual(['free']);
  });
});

describe('experiments and entitlements over HTTP', () => {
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
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('shows no experiments until the flag is on, then a stable variant', async () => {
    const kit = staffKit(() => ctx, clock);
    const admin = await kit.signIn(ADMIN.email, ADMIN.password);
    const { token } = await newProfile(ctx.http);
    expect((await ctx.http().get('/v1/experiments').set(auth(token))).body.assignments).toEqual([]);
    await kit.post(`/v1/console/flags/experiment.${exp.key}`, admin, {
      enabled: true,
      reason: 'start the experiment',
    });
    const first = (await ctx.http().get('/v1/experiments').set(auth(token))).body.assignments;
    const second = (await ctx.http().get('/v1/experiments').set(auth(token))).body.assignments;
    expect(first).toHaveLength(1);
    expect(first).toEqual(second);
  });
  it('records an exposure once and refuses unknown or stopped experiments', async () => {
    const kit = staffKit(() => ctx, clock);
    const admin = await kit.signIn(ADMIN.email, ADMIN.password);
    const { token } = await newProfile(ctx.http);
    expect(
      (await ctx.http().post(`/v1/experiments/${exp.key}/exposure`).set(auth(token))).status,
    ).toBe(404);
    await kit.post(`/v1/console/flags/experiment.${exp.key}`, admin, {
      enabled: true,
      reason: 'start the experiment',
    });
    expect(
      (await ctx.http().post(`/v1/experiments/${exp.key}/exposure`).set(auth(token))).status,
    ).toBe(204);
    expect(
      (await ctx.http().post(`/v1/experiments/${exp.key}/exposure`).set(auth(token))).status,
    ).toBe(204);
    expect((await ctx.http().post('/v1/experiments/nope/exposure').set(auth(token))).status).toBe(
      404,
    );
    expect((await ctx.http().get('/v1/experiments')).status).toBe(401);
  });
  it('gated learner paths still work for a profile that holds the free entitlement', async () => {
    const { token } = await newProfile(ctx.http);
    for (const path of ['/v1/progress', '/v1/pack/keys'])
      expect((await ctx.http().get(path).set(auth(token))).status).toBe(200);
  });
});
