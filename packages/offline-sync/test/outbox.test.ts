import { describe, expect, it } from 'vitest';
import type { IngestResponse, IngestResult } from '@chordially/contracts';
import {
  DEFAULT_RETRY,
  planSettlement,
  retryDelay,
  RETRYABLE_OUTCOMES,
  syncOutbox,
} from '../src/outbox';
import type { IngestTransport, OutboxStorage, Settlement } from '../src/outbox';

interface Rec {
  evidenceId: string;
  deviceSeq: number;
}
const rec = (n: number): Rec => ({ evidenceId: `e${n}`, deviceSeq: n });

/** A device outbox that never deletes: records are only marked, as in the real store. */
class FakeOutbox implements OutboxStorage<Rec> {
  readonly all = new Map<string, { rec: Rec; synced: boolean; reason?: string }>();
  constructor(records: Rec[]) {
    for (const r of records) this.all.set(r.evidenceId, { rec: r, synced: false });
  }
  async unsynced(limit: number) {
    return [...this.all.values()]
      .filter((x) => !x.synced)
      .map((x) => x.rec)
      .sort((a, b) => a.deviceSeq - b.deviceSeq)
      .slice(0, limit);
  }
  async markSynced(results: Settlement[]) {
    for (const r of results) {
      const row = this.all.get(r.evidenceId);
      if (row) {
        row.synced = true;
        if (r.rejectedReason) row.reason = r.rejectedReason;
      }
    }
  }
  get pending() {
    return [...this.all.values()].filter((x) => !x.synced).map((x) => x.rec.evidenceId);
  }
}

const ok = (
  id: string,
  status: IngestResult['status'] = 'accepted',
  extra: Partial<IngestResult> = {},
): IngestResult => ({ evidenceId: id, status, ...extra });
const response = (results: IngestResult[]): IngestResponse => ({
  batchId: 'b',
  receivedAt: new Date().toISOString(),
  results,
});
const httpError = (status: number) => Object.assign(new Error(`http ${status}`), { status });

/** A scripted server: each call returns or throws the next step. */
const script = (
  steps: (((records: Rec[]) => IngestResponse) | Error)[],
): IngestTransport<Rec> & { calls: Rec[][] } => {
  const calls: Rec[][] = [];
  return {
    calls,
    async ingest(records) {
      calls.push(records);
      const step = steps[Math.min(calls.length - 1, steps.length - 1)] as
        ((r: Rec[]) => IngestResponse) | Error;
      if (step instanceof Error) throw step;
      return step(records);
    },
  };
};
const acceptAll = (records: Rec[]) => response(records.map((r) => ok(r.evidenceId)));

describe('planSettlement', () => {
  const sent = new Set(['a', 'b', 'c']);
  it('settles accepted and duplicate; parks rejections with their reason', () => {
    const plan = planSettlement(sent, [
      ok('a'),
      ok('b', 'duplicate'),
      ok('c', 'rejected_malformed', { reasonCode: 'invalid_response' }),
    ]);
    expect(plan).toEqual([
      { evidenceId: 'a' },
      { evidenceId: 'b' },
      { evidenceId: 'c', rejectedReason: 'invalid_response' },
    ]);
  });
  it("carries the server's own verdict (marking, trust, eligibility) with an accepted record", () => {
    const plan = planSettlement(sent, [
      ok('a', 'accepted', { serverCorrect: true, trust: 'P', eligibility: 'eligible' }),
      ok('b', 'accepted', {
        serverCorrect: false,
        trust: 'X',
        eligibility: 'excluded',
        reasons: ['assisted'],
      }),
      ok('c', 'rejected_conflict', { reasonCode: 'conflict', serverCorrect: true }),
    ]);
    expect(plan).toEqual([
      {
        evidenceId: 'a',
        verification: { serverCorrect: true, trust: 'P', eligibility: 'eligible' },
      },
      {
        evidenceId: 'b',
        verification: {
          serverCorrect: false,
          trust: 'X',
          eligibility: 'excluded',
          reasons: ['assisted'],
        },
      },
      { evidenceId: 'c', rejectedReason: 'conflict' },
    ]);
  });
  it('keeps a retryable unknown item queued and parks a permanent one', () => {
    expect(
      planSettlement(sent, [
        ok('a', 'unknown_item', { retryable: true }),
        ok('b', 'unknown_item', { retryable: false }),
      ]),
    ).toEqual([{ evidenceId: 'b', rejectedReason: 'unknown_item' }]);
  });
  it('keeps a release mismatch the server says is retryable queued, and parks one that is final with its reason', () => {
    expect(
      planSettlement(sent, [
        ok('a', 'release_mismatch', { retryable: true, reasonCode: 'release_not_live' }),
        ok('b', 'release_mismatch', { retryable: false, reasonCode: 'unknown_release' }),
      ]),
    ).toEqual([{ evidenceId: 'b', rejectedReason: 'unknown_release' }]);
  });
  it('ignores results for records that were not sent, without an id, or repeated', () => {
    expect(
      planSettlement(sent, [
        ok('zzz'),
        { evidenceId: null, status: 'rejected_malformed' },
        ok('a'),
        ok('a'),
      ]),
    ).toEqual([{ evidenceId: 'a' }]);
  });
  it('treats a conflict as final: the server keeps the original', () => {
    expect(
      planSettlement(sent, [ok('a', 'rejected_conflict', { reasonCode: 'id_conflict' })]),
    ).toEqual([{ evidenceId: 'a', rejectedReason: 'id_conflict' }]);
  });
});

describe('client sync chaos tests (R0-J)', () => {
  it('uploads in order and in batches, then reports nothing to do', async () => {
    const box = new FakeOutbox([rec(3), rec(1), rec(2), rec(5), rec(4)]);
    const server = script([acceptAll]);
    expect(await syncOutbox(box, server, { batchSize: 2 })).toBe('synced');
    expect(server.calls.map((c) => c.map((r) => r.deviceSeq))).toEqual([[1, 2], [3, 4], [5]]);
    expect(box.pending).toEqual([]);
    expect(await syncOutbox(box, server, { batchSize: 2 })).toBe('nothing');
  });
  it('offline: a network failure keeps every record queued and loses nothing', async () => {
    const box = new FakeOutbox([rec(1), rec(2)]);
    expect(
      await syncOutbox(box, script([new TypeError('Failed to fetch')]), { batchSize: 10 }),
    ).toBe('offline');
    expect(box.pending).toEqual(['e1', 'e2']);
    // A 503 is a temporary server failure, reported as such; the records stay queued all the same.
    expect(await syncOutbox(box, script([httpError(503)]), { batchSize: 10 })).toBe('server_error');
    expect(box.pending).toEqual(['e1', 'e2']);
  });
  it('drops mid-run: what was settled stays settled, the rest goes next time', async () => {
    const box = new FakeOutbox([rec(1), rec(2), rec(3), rec(4)]);
    const server = script([acceptAll, new TypeError('connection lost')]);
    expect(await syncOutbox(box, server, { batchSize: 2 })).toBe('offline');
    expect(box.pending).toEqual(['e3', 'e4']);
    expect(await syncOutbox(box, script([acceptAll]), { batchSize: 2 })).toBe('synced');
    expect(box.pending).toEqual([]);
  });
  it('a lost response is harmless: the resend comes back as duplicate and settles', async () => {
    const box = new FakeOutbox([rec(1), rec(2)]);
    expect(await syncOutbox(box, script([new TypeError('response lost')]), { batchSize: 10 })).toBe(
      'offline',
    );
    const dup = script([(records) => response(records.map((r) => ok(r.evidenceId, 'duplicate')))]);
    expect(await syncOutbox(box, dup, { batchSize: 10 })).toBe('synced');
    expect(box.pending).toEqual([]);
  });
  it('a partial answer settles what it mentions and stops instead of looping on the rest', async () => {
    const box = new FakeOutbox([rec(1), rec(2), rec(3)]);
    const server = script([
      (records) => response([ok(records[0]!.evidenceId)]),
      () => response([]),
    ]);
    await syncOutbox(box, server, { batchSize: 10, maxRounds: 50 });
    expect(box.pending).toEqual(['e2', 'e3']);
    expect(server.calls).toHaveLength(2);
  });
  it('an all-retryable answer stops the run without spinning', async () => {
    const box = new FakeOutbox([rec(1)]);
    const server = script([
      (records) =>
        response(records.map((r) => ok(r.evidenceId, 'unknown_item', { retryable: true }))),
    ]);
    expect(await syncOutbox(box, server, { batchSize: 10 })).toBe('nothing');
    expect(server.calls).toHaveLength(1);
    expect(box.pending).toEqual(['e1']);
  });
  it('401 stops for re-authentication and keeps everything queued', async () => {
    const box = new FakeOutbox([rec(1)]);
    expect(await syncOutbox(box, script([httpError(401)]), { batchSize: 10 })).toBe('unauthorised');
    expect(box.pending).toEqual(['e1']);
  });
  it('a refused device keeps its records queued, not parked, and says so; the rest of the batch still settles', async () => {
    for (const reasonCode of ['unknown_device', 'device_revoked']) {
      const box = new FakeOutbox([rec(1), rec(2), rec(3)]);
      const server = script([
        () =>
          response([
            ok('e1'),
            ok('e2', 'rejected_malformed', { reasonCode }),
            ok('e3', 'rejected_malformed', { reasonCode }),
          ]),
      ]);
      expect(await syncOutbox(box, server, { batchSize: 10 })).toBe('device_refused');
      expect(box.pending).toEqual(['e2', 'e3']);
      expect(box.all.get('e2')?.reason).toBeUndefined();
      expect(server.calls).toHaveLength(1);
    }
  });
  it('a malformed record for any other reason is still parked', () => {
    expect(
      planSettlement(new Set(['a']), [
        ok('a', 'rejected_malformed', { reasonCode: 'invalid_response' }),
      ]),
    ).toEqual([{ evidenceId: 'a', rejectedReason: 'invalid_response' }]);
  });
  it('settles a row from the server’s authoritative duplicate verdict, once, without parking or resending it', async () => {
    const box = new FakeOutbox([rec(1)]);
    const server = script([
      (r) =>
        response(
          r.map((x) =>
            ok(x.evidenceId, 'duplicate', {
              trust: 'P',
              eligibility: 'eligible',
              reasons: [],
              serverCorrect: true,
            }),
          ),
        ),
    ]);
    const settled: Settlement[] = [];
    const storage: OutboxStorage<Rec> = {
      unsynced: (n) => box.unsynced(n),
      async markSynced(results) {
        settled.push(...results);
        await box.markSynced(results);
      },
    };
    expect(await syncOutbox(storage, server, { batchSize: 10 })).toBe('synced');
    expect(settled).toEqual([
      {
        evidenceId: 'e1',
        verification: { serverCorrect: true, trust: 'P', eligibility: 'eligible', reasons: [] },
      },
    ]);
    expect(box.pending).toEqual([]);
    expect(box.all.get('e1')?.reason).toBeUndefined();
    expect(box.all.size).toBe(1);
    expect(server.calls).toHaveLength(1);
  });
  it('429 backs off without parking anything', async () => {
    const box = new FakeOutbox([rec(1)]);
    expect(await syncOutbox(box, script([httpError(429)]), { batchSize: 10 })).toBe('rate_limited');
    expect(box.pending).toEqual(['e1']);
  });
  it('a batch the server will never accept (4xx) is parked with its status and is not retried forever', async () => {
    const box = new FakeOutbox([rec(1), rec(2)]);
    const server = script([httpError(400)]);
    await syncOutbox(box, server, { batchSize: 10 });
    expect(box.pending).toEqual([]);
    expect(box.all.get('e1')?.reason).toBe('http_400');
    expect(box.all.get('e2')?.reason).toBe('http_400');
    // The batch once, then each record once on its own; nothing after that.
    expect(server.calls.map((c) => c.map((r) => r.evidenceId))).toEqual([
      ['e1', 'e2'],
      ['e1'],
      ['e2'],
    ]);
    expect(await syncOutbox(box, server, { batchSize: 10 })).toBe('nothing');
    expect(server.calls).toHaveLength(3);
  });
  it('a 4xx for a batch parks only the record the server refuses on its own; the others are delivered', async () => {
    const box = new FakeOutbox([rec(1), rec(2), rec(3)]);
    const server: IngestTransport<Rec> & { calls: Rec[][] } = {
      calls: [],
      async ingest(records) {
        this.calls.push(records);
        if (records.some((r) => r.evidenceId === 'e2')) throw httpError(413);
        return acceptAll(records);
      },
    };
    expect(await syncOutbox(box, server, { batchSize: 10 })).toBe('synced');
    expect(box.pending).toEqual([]);
    expect(box.all.get('e1')?.reason).toBeUndefined();
    expect(box.all.get('e2')?.reason).toBe('http_413');
    expect(box.all.get('e3')?.reason).toBeUndefined();
  });
  it('a temporary server failure (5xx, 408) keeps everything queued and is reported apart from being offline', async () => {
    for (const status of [500, 502, 503, 408]) {
      const box = new FakeOutbox([rec(1), rec(2)]);
      expect(await syncOutbox(box, script([httpError(status)]), { batchSize: 10 })).toBe(
        'server_error',
      );
      expect(box.pending).toEqual(['e1', 'e2']);
    }
    const box = new FakeOutbox([rec(1)]);
    expect(
      await syncOutbox(box, script([new TypeError('Failed to fetch')]), { batchSize: 10 }),
    ).toBe('offline');
  });
  it('a temporary failure while isolating a refused batch stops the run and keeps the rest queued', async () => {
    const box = new FakeOutbox([rec(1), rec(2)]);
    const server = script([httpError(400), acceptAll, httpError(503)]);
    expect(await syncOutbox(box, server, { batchSize: 10 })).toBe('server_error');
    expect(box.pending).toEqual(['e2']);
  });
  it('never deletes: whatever the server says, every record is still in the store afterwards', async () => {
    const ids = [
      'accepted',
      'duplicate',
      'rejected_malformed',
      'rejected_conflict',
      'unknown_item',
    ] as const;
    const box = new FakeOutbox(ids.map((_, i) => rec(i + 1)));
    await syncOutbox(
      box,
      script([
        (records) =>
          response(records.map((r, i) => ok(r.evidenceId, ids[i], { retryable: false }))),
      ]),
      { batchSize: 10 },
    );
    expect(box.all.size).toBe(ids.length);
  });
  it('is idempotent under repeated and overlapping runs', async () => {
    const box = new FakeOutbox([rec(1), rec(2), rec(3)]);
    const server = script([acceptAll]);
    const runs = await Promise.all([1, 2, 3].map(() => syncOutbox(box, server, { batchSize: 10 })));
    expect(box.pending).toEqual([]);
    expect(runs).toContain('synced');
  });
});

describe('retry policy', () => {
  it('backs off exponentially with jitter, capped, and stops after the bounded number of attempts', () => {
    const lo = () => 0;
    const hi = () => 0.999999;
    expect(retryDelay(1, DEFAULT_RETRY, lo)).toBe(1_000);
    expect(retryDelay(1, DEFAULT_RETRY, hi)).toBe(2_000);
    expect(retryDelay(3, DEFAULT_RETRY, lo)).toBe(4_000);
    expect(retryDelay(8, DEFAULT_RETRY, hi)).toBeLessThanOrEqual(DEFAULT_RETRY.maxMs);
    expect(retryDelay(20, { ...DEFAULT_RETRY, maxAttempts: 30 }, hi)).toBe(DEFAULT_RETRY.maxMs);
    expect(retryDelay(DEFAULT_RETRY.maxAttempts + 1)).toBeNull();
    expect(retryDelay(0)).toBeNull();
  });
  it('treats only undecided outcomes as retryable', () => {
    expect([...RETRYABLE_OUTCOMES].sort()).toEqual(['offline', 'rate_limited', 'server_error']);
  });
});
