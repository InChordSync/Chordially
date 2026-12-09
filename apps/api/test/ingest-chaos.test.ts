import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  correctResponse,
  FakeClock,
  mainItems,
  newProfile,
  recorder,
  startApp,
  wrongResponse,
} from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let clock: FakeClock;
let record: ReturnType<typeof recorder>;
beforeEach(async () => {
  clock = new FakeClock();
  record = recorder(clock);
  ctx = await startApp({ EVIDENCE_ANOMALY_PER_HOUR: '8' }, clock);
});
afterEach(async () => {
  await ctx.app.close();
});

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const send = (token: string, records: unknown[]) =>
  ctx.http().post('/v1/evidence').set(auth(token)).send({ records });
const statuses = (res: { body: { results: { status: string }[] } }) =>
  res.body.results.map((r) => r.status);
const progress = async (token: string) =>
  (await ctx.http().get('/v1/progress').set(auth(token))).body;

describe('server chaos tests (R0-H)', () => {
  it('duplicates: the same record many times, in and across batches, counts once', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const r = record(deviceId, mainItems('QE2')[0]!.id, 0);
    expect(statuses(await send(token, [r, r, r]))).toEqual(['accepted', 'duplicate', 'duplicate']);
    expect(statuses(await send(token, [r]))).toEqual(['duplicate']);
    const qe2 = (await progress(token)).objectives.find(
      (o: { objectiveId: string }) => o.objectiveId === 'QE2',
    );
    expect(qe2.qualifyingAttempts).toBe(1);
  });

  it('conflicts: the same id with a different payload is rejected and the original is kept', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const items = mainItems('QE2');
    const r = record(deviceId, items[0]!.id, 0);
    await send(token, [r]);
    const res = await send(token, [
      { ...r, response: wrongResponse(items[0]!.id) },
      { ...r, itemId: items[1]!.id, response: correctResponse(items[1]!.id) },
    ]);
    expect(statuses(res)).toEqual(['rejected_conflict', 'rejected_conflict']);
    expect(statuses(await send(token, [r]))).toEqual(['duplicate']);
  });

  it('a conflict inside one batch is detected without touching storage', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const r = record(deviceId, mainItems('QE2')[0]!.id, 0);
    expect(
      statuses(await send(token, [r, { ...r, response: wrongResponse(mainItems('QE2')[0]!.id) }])),
    ).toEqual(['accepted', 'rejected_conflict']);
  });

  it('forged fields: trust, eligibility, receipt data and objective links cannot be set by the client', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const item = mainItems('QE2')[0]!.id;
    const forgeries = [
      { trust: 'P' },
      { eligibility: 'eligible' },
      { receivedAt: clock.now().toISOString() },
      { ingestSeq: 0 },
      { ingestBatchSeq: 0 },
      { correct: true },
      { status: 'accepted' },
    ];
    const res = await send(
      token,
      forgeries.map((f, i) => ({ ...record(deviceId, item, i), ...f })),
    );
    expect(statuses(res).every((s) => s === 'rejected_malformed')).toBe(true);
    expect(
      (await progress(token)).objectives.find(
        (o: { objectiveId: string }) => o.objectiveId === 'QE2',
      ).state,
    ).toBe('not_started');
  });

  it('malformed records are rejected individually: wrong types, missing fields, junk, null', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const good = record(deviceId, mainItems('QE2')[0]!.id, 0);
    const res = await send(token, [
      null,
      42,
      'x',
      {},
      { ...good, evidenceId: 'nope' },
      { ...good, activeMs: -1 },
      { ...good, mode: 'cheat' },
      good,
    ]);
    expect(statuses(res)).toEqual([...Array(7).fill('rejected_malformed'), 'accepted']);
  });

  it('an unknown item is retryable for 24 hours, then permanent', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const fresh = await send(token, [record(deviceId, 'GHOST', 0)]);
    expect(fresh.body.results[0]).toMatchObject({ status: 'unknown_item', retryable: true });
    const stale = await send(token, [
      record(deviceId, 'GHOST', 1, {
        answeredAt: new Date(clock.now().getTime() - 2 * 86_400_000).toISOString(),
      }),
    ]);
    expect(stale.body.results[0]).toMatchObject({ status: 'unknown_item', retryable: false });
  });

  it('a device that is not registered to the profile cannot submit evidence', async () => {
    const { token } = await newProfile(ctx.http);
    expect(
      (await send(token, [record(randomUUID(), mainItems('QE2')[0]!.id, 0)])).body.results[0],
    ).toMatchObject({ status: 'rejected_malformed', reasonCode: 'unknown_device' });
  });

  it('late evidence is accepted at level L and counts under the same rules; the transition is logged as late_evidence', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const items = mainItems('QE2');
    clock.advanceDays(0);
    const claimed = new Date(clock.now().getTime() - 3 * 3_600_000);
    // Claimed three hours ago: inside the bounds (device registered at the same instant minus tolerance would fail), so register first.
    clock.time = new Date(clock.now().getTime() + 6 * 3_600_000);
    const late = record(deviceId, items[0]!.id, 0, {
      answeredAt: new Date(clock.now().getTime() - 3 * 3_600_000).toISOString(),
      presentedAt: new Date(clock.now().getTime() - 3 * 3_600_000 - 30_000).toISOString(),
    });
    void claimed;
    const res = await send(token, [late]);
    expect(res.body.results[0]).toMatchObject({
      status: 'accepted',
      trust: 'L',
      eligibility: 'eligible',
    });
    const log = (await ctx.http().get('/v1/progress/transitions').set(auth(token))).body
      .transitions;
    expect(log.at(-1)).toMatchObject({
      objectiveId: 'QE2',
      toState: 'learning',
      trigger: 'late_evidence',
    });
  });

  it('volume anomaly: records beyond the threshold are held, retained, and never count', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const items = mainItems('QE2');
    const batch = Array.from({ length: 10 }, (_, i) =>
      record(deviceId, items[i % items.length]!.id, i),
    );
    const res = await send(token, batch);
    expect(
      res.body.results.every(
        (r: { eligibility: string; reasons: string[] }) =>
          r.eligibility === 'held' && r.reasons.includes('held_anomaly'),
      ),
    ).toBe(true);
    expect(
      (await progress(token)).objectives.find(
        (o: { objectiveId: string }) => o.objectiveId === 'QE2',
      ).state,
    ).toBe('not_started');
  });

  it('concurrent uploads of the same record store it exactly once', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const r = record(deviceId, mainItems('QE2')[0]!.id, 0);
    const all = await Promise.all(Array.from({ length: 6 }, () => send(token, [r])));
    const outcomes = all.map((x) => x.body.results[0].status);
    expect(outcomes.filter((o) => o === 'accepted')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(5);
  });

  it('projection is reproducible by replay: the same evidence always gives the same progress', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    let seq = 0;
    for (const item of mainItems('QE2')) await send(token, [record(deviceId, item.id, seq++)]);
    const first = await progress(token);
    const second = await progress(token);
    expect(second.objectives).toEqual(first.objectives);
    expect(
      first.objectives.find((o: { objectiveId: string }) => o.objectiveId === 'QE2').state,
    ).toBe('mastered');
  });

  it('the transition log records each state change once, in order', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    let seq = 0;
    for (const item of mainItems('QE2')) await send(token, [record(deviceId, item.id, seq++)]);
    const log = (await ctx.http().get('/v1/progress/transitions').set(auth(token))).body
      .transitions as {
      objectiveId: string;
      fromState: string;
      toState: string;
      trigger: string;
    }[];
    const qe2 = log.filter((t) => t.objectiveId === 'QE2');
    expect(qe2[0]).toMatchObject({
      fromState: 'not_started',
      toState: 'learning',
      trigger: 'ingest',
    });
    expect(qe2.at(-1)?.toState).toBe('mastered');
    for (let i = 1; i < qe2.length; i += 1) expect(qe2[i]?.fromState).toBe(qe2[i - 1]?.toState);
  });
});
