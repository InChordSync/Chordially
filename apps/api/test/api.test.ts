import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config/config';
import { FakeClock, mainItems, newProfile, recorder, startApp, wrongResponse } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let clock: FakeClock;
let record: ReturnType<typeof recorder>;
beforeEach(async () => {
  clock = new FakeClock();
  record = recorder(clock);
  ctx = await startApp({}, clock);
});
afterEach(async () => {
  await ctx.app.close();
});

describe('configuration', () => {
  const base = { TOKEN_SECRET: 'x'.repeat(32), PACK_PUBLIC_DIR: 'a', PACK_KEYS_DIR: 'b' };
  it('fails fast and lists every problem without echoing secrets', () => {
    expect(() => loadConfig({ TOKEN_SECRET: 'short-secret-value', STORE: 'prisma' })).toThrow(
      /TOKEN_SECRET.*DATABASE_URL|DATABASE_URL.*TOKEN_SECRET|PACK_PUBLIC_DIR/s,
    );
    try {
      loadConfig({ TOKEN_SECRET: 'short-secret-value' });
    } catch (e) {
      expect(String(e)).not.toContain('short-secret-value');
    }
  });
  it('refuses the in-memory store in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', STORE: 'memory' })).toThrow(
      /not allowed in production/,
    );
  });
  it('applies safe defaults', () => {
    const c = loadConfig({ ...base, DATABASE_URL: 'postgresql://x' });
    expect(c.PORT).toBe(3000);
    expect(c.CORS_ORIGINS).toEqual([]);
  });
});

describe('health and hardening', () => {
  it('reports liveness and readiness', async () => {
    expect((await ctx.http().get('/v1/health')).body).toEqual({ status: 'ok' });
    const ready = await ctx.http().get('/v1/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.packStatus).toBe('draft');
  });
  it('sets security headers and hides the framework', async () => {
    const res = await ctx.http().get('/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
  it('returns problem details for unknown routes', async () => {
    const res = await ctx.http().get('/nope');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });
  it('rejects oversized bodies', async () => {
    const res = await ctx
      .http()
      .post('/v1/profiles')
      .send({ deviceId: 'x'.repeat(400_000) });
    expect(res.status).toBe(413);
  });
});

describe('profiles and auth', () => {
  it('creates an anonymous profile and token', async () => {
    const p = await newProfile(ctx.http);
    expect(p.res.status).toBe(201);
    expect(p.token).toMatch(/^[\w-]+\.[\w-]+$/);
  });
  it('validates the device id with problem details', async () => {
    const res = await ctx.http().post('/v1/profiles').send({ deviceId: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.errors[0].path).toBe('deviceId');
  });
  it('requires a valid bearer token', async () => {
    expect((await ctx.http().get('/v1/progress')).status).toBe(401);
    expect(
      (await ctx.http().get('/v1/progress').set('Authorization', 'Bearer abc.def')).status,
    ).toBe(401);
    const { token } = await newProfile(ctx.http);
    const [payload] = token.split('.');
    expect(
      (await ctx.http().get('/v1/progress').set('Authorization', `Bearer ${payload}.AAAA`)).status,
    ).toBe(401);
    expect(
      (await ctx.http().get('/v1/progress').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(200);
  });
  it('rejects an expired token', async () => {
    const { token } = await newProfile(ctx.http);
    clock.advanceDays(400);
    expect(
      (await ctx.http().get('/v1/progress').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(401);
  });
  it('rate limits profile creation', async () => {
    const limited = await startApp({ PROFILE_RATE_LIMIT_PER_MINUTE: '2' });
    const codes: number[] = [];
    for (let i = 0; i < 4; i += 1)
      codes.push(
        (await limited.http().post('/v1/profiles').send({ deviceId: randomUUID() })).status,
      );
    await limited.app.close();
    expect(codes).toEqual([201, 201, 429, 429]);
  });
});

describe('evidence ingest', () => {
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('re-marks on the server whatever the client claims, and keeps the claim only as information', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const item = mainItems('QE2')[0]!.id;
    const rec = record(deviceId, item, 0, { response: wrongResponse(item), clientMark: true });
    const res = await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(token))
      .send({ records: [rec] });
    expect(res.status).toBe(200);
    expect(res.body.results[0]).toMatchObject({
      status: 'accepted',
      trust: 'P',
      eligibility: 'eligible',
      serverCorrect: false,
    });
  });

  it('rejects forged server-owned fields as malformed, without sinking the rest of the batch', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const items = mainItems('QE2');
    const forged = [
      { correct: true },
      { trust: 'P' },
      { receivedAt: '2026-01-01T00:00:00.000Z' },
      { ingestSeq: 1 },
    ];
    const records = [
      ...forged.map((f, i) => ({ ...record(deviceId, items[0]!.id, i), ...f })),
      record(deviceId, items[1]!.id, 9),
    ];
    const res = await ctx.http().post('/v1/evidence').set(auth(token)).send({ records });
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual([
      'rejected_malformed',
      'rejected_malformed',
      'rejected_malformed',
      'rejected_malformed',
      'accepted',
    ]);
  });

  it('is idempotent: a retry reports duplicate and does not double count', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const rec = record(deviceId, mainItems('QE2')[0]!.id, 0);
    await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(token))
      .send({ records: [rec] });
    const again = await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(token))
      .send({ records: [rec, rec] });
    expect(again.body.results.map((r: { status: string }) => r.status)).toEqual([
      'duplicate',
      'duplicate',
    ]);
    const progress = await ctx.http().get('/v1/progress').set(auth(token));
    expect(
      progress.body.objectives.find((o: { objectiveId: string }) => o.objectiveId === 'QE2')
        .qualifyingAttempts,
    ).toBe(1);
  });

  it('rejects unknown items and unparseable numeric responses without failing the batch', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const numeric = mainItems('QE1').find((i) => i.responseType === 'numeric')!.id;
    const good = record(deviceId, mainItems('QE2')[0]!.id, 2);
    const res = await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(token))
      .send({
        records: [
          record(deviceId, 'GHOST', 0),
          record(deviceId, numeric, 1, { response: 'banana' }),
          good,
        ],
      });
    expect(
      res.body.results.map(
        (r: { status: string; reasonCode?: string }) => r.reasonCode ?? r.status,
      ),
    ).toEqual(['unknown_item', 'invalid_response', 'accepted']);
  });

  it('refuses another profile re-using an evidence id', async () => {
    const a = await newProfile(ctx.http);
    const b = await newProfile(ctx.http);
    const rec = record(a.deviceId, mainItems('QE2')[0]!.id, 0);
    await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(a.token))
      .send({ records: [rec] });
    const res = await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(b.token))
      .send({ records: [{ ...rec, deviceId: b.deviceId }] });
    expect(res.body.results[0]).toMatchObject({
      status: 'rejected_conflict',
      reasonCode: 'id_conflict',
    });
  });

  it('assigns trust by the server: P when promptly received, X with reasons when assisted or learn mode', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const [a, b, c] = mainItems('QE3');
    const res = await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(token))
      .send({
        records: [
          record(deviceId, a!.id, 0),
          record(deviceId, b!.id, 1, { mode: 'learn' }),
          record(deviceId, c!.id, 2, { assisted: true }),
        ],
      });
    expect(res.body.results.map((r: { trust: string }) => r.trust)).toEqual(['P', 'X', 'X']);
    expect(res.body.results.map((r: { reasons: string[] }) => r.reasons)).toEqual([
      [],
      ['not_mastery_evidence'],
      ['assisted'],
    ]);
  });

  it('validates the request shape strictly', async () => {
    const { token } = await newProfile(ctx.http);
    const bad = await ctx.http().post('/v1/evidence').set(auth(token)).send({ records: 'nope' });
    expect(bad.status).toBe(400);
    expect(bad.body.status).toBe(400);
    expect(
      (await ctx.http().post('/v1/evidence').set(auth(token)).send({ records: [] })).status,
    ).toBe(400);
    expect((await ctx.http().post('/v1/evidence').send({ records: [] })).status).toBe(401);
  });
});

describe('progress derived from evidence', () => {
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const objectiveState = async (token: string, id: string) =>
    (await ctx.http().get('/v1/progress').set(auth(token))).body.objectives.find(
      (o: { objectiveId: string }) => o.objectiveId === id,
    );

  it('starts every objective at not_started with counts, not an average', async () => {
    const { token } = await newProfile(ctx.http);
    const res = await ctx.http().get('/v1/progress').set(auth(token));
    expect(res.body.objectives).toHaveLength(7);
    expect(res.body.counts).toMatchObject({ not_started: 7, mastered: 0 });
    expect(res.body).not.toHaveProperty('percent');
  });

  it('reaches Mastered through answers on different items, with a reason', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    let seq = 0;
    for (const item of mainItems('QE2')) {
      await ctx
        .http()
        .post('/v1/evidence')
        .set(auth(token))
        .send({ records: [record(deviceId, item.id, seq++)] });
    }
    const state = await objectiveState(token, 'QE2');
    expect(state.state).toBe('mastered');
    expect(state.reason).toMatch(/Mastered/);
  });

  it('never reaches Mastered by repeating one item, even over many days (AC-G-5)', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const item = mainItems('QE2')[0]!.id;
    for (let i = 0; i < 6; i += 1) {
      await ctx
        .http()
        .post('/v1/evidence')
        .set(auth(token))
        .send({ records: [record(deviceId, item, i)] });
      clock.advanceDays(1);
    }
    expect((await objectiveState(token, 'QE2')).state).toBe('learning');
  });

  it('measures spacing by arrival time: an answer claiming an old date cannot fake a 7-day gap', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const item = mainItems('QE2')[0]!.id;
    await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(token))
      .send({ records: [record(deviceId, item, 0)] });
    const res = await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(token))
      .send({
        records: [
          record(deviceId, item, 1, {
            answeredAt: new Date(clock.now().getTime() - 8 * 86_400_000).toISOString(),
            presentedAt: new Date(clock.now().getTime() - 8 * 86_400_000 - 30_000).toISOString(),
          }),
        ],
      });
    // An impossible claim (before the device or the release existed) is retained but excluded.
    expect(res.body.results[0]).toMatchObject({
      status: 'accepted',
      trust: 'X',
      reasons: ['out_of_bounds'],
    });
    expect((await objectiveState(token, 'QE2')).qualifyingAttempts).toBe(1);
  });

  it('keeps profiles isolated', async () => {
    const a = await newProfile(ctx.http);
    const b = await newProfile(ctx.http);
    await ctx
      .http()
      .post('/v1/evidence')
      .set(auth(a.token))
      .send({ records: [record(a.deviceId, mainItems('QE2')[0]!.id, 0)] });
    expect((await objectiveState(b.token, 'QE2')).state).toBe('not_started');
    expect((await objectiveState(a.token, 'QE2')).state).toBe('learning');
  });
});

describe('pack keys for offline marking', () => {
  it('requires auth and returns keys with the pack hash', async () => {
    expect((await ctx.http().get('/v1/pack/keys')).status).toBe(401);
    const { token } = await newProfile(ctx.http);
    const res = await ctx.http().get('/v1/pack/keys').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.keys.length).toBeGreaterThan(30);
    expect(res.body.contentHash).toHaveLength(64);
  });
});
