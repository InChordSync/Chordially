import { describe, expect, it, vi } from 'vitest';
import { indexedDB } from 'fake-indexeddb';
import type { ItemKey, PackItem } from '@chordially/contracts';
import { ApiClient, ApiError } from '../src/lib/api';
import { LocalStore, openAppDb } from '../src/lib/db';
import type { LocalEvidence } from '../src/lib/db';
import { formatClock, scoreExam } from '../src/lib/exam';
import { selectNextItem } from '../src/lib/practice';
import { syncOutbox } from '../src/lib/sync';

const item = (
  id: string,
  difficulty: PackItem['difficulty'],
  targets: string[] = [],
): PackItem => ({
  id,
  objectiveId: 'QE2',
  difficulty,
  kind: 'procedural',
  bank: 'main',
  responseType: 'numeric',
  stemHtml: id,
  targetsMisconceptions: targets,
  status: 'draft',
});
const pool = [
  item('e1', 'easy'),
  item('i1', 'intermediate'),
  item('i2', 'intermediate', ['M4']),
  item('c1', 'challenging'),
];

describe('selectNextItem', () => {
  it('starts easy and prefers unseen items', () => {
    expect(selectNextItem(pool, [])?.id).toBe('e1');
  });
  it('steps up after a correct answer and down after a mistake', () => {
    expect(selectNextItem(pool, [{ itemId: 'e1', correct: true, at: 1 }])?.difficulty).toBe(
      'intermediate',
    );
    expect(selectNextItem(pool, [{ itemId: 'c1', correct: false, at: 1 }])?.difficulty).toBe(
      'intermediate',
    );
  });
  it('never repeats the item just answered while others exist', () => {
    for (const id of ['e1', 'i1', 'c1'])
      expect(selectNextItem(pool, [{ itemId: id, correct: true, at: 1 }])?.id).not.toBe(id);
  });
  it('targets a persistent misconception', () => {
    expect(selectNextItem(pool, [{ itemId: 'e1', correct: true, at: 1 }], ['M4'])?.id).toBe('i2');
  });
  it('covers every item before repeating any', () => {
    const seen: { itemId: string; correct: boolean; at: number }[] = [];
    for (let n = 0; n < pool.length; n += 1) {
      const next = selectNextItem(pool, seen)!;
      expect(seen.some((s) => s.itemId === next.id)).toBe(false);
      seen.push({ itemId: next.id, correct: true, at: n + 1 });
    }
  });
  it('returns nothing for an empty pool and ignores mock items', () => {
    expect(selectNextItem([], [])).toBeUndefined();
    expect(selectNextItem([{ ...item('m', 'easy'), bank: 'mock' }], [])).toBeUndefined();
  });
});

describe('scoreExam', () => {
  const items = [item('a', 'easy'), item('b', 'easy'), item('c', 'easy')];
  const keys = new Map<string, ItemKey>(
    items.map((i) => [
      i.id,
      {
        itemId: i.id,
        responseType: 'numeric',
        accepted: [{ value: 2, tolerance: 1e-6 }],
        commonWrong: [{ value: 3, tolerance: 1e-6, misconceptionId: 'M1' }],
        solutionHtml: null,
        followUp: null,
      },
    ]),
  );
  it('marks correct, wrong, and unanswered separately', () => {
    const r = scoreExam(items, keys, { a: '2', b: '3' });
    expect(r.correct).toBe(1);
    expect(r.total).toBe(3);
    expect(r.items.map((i) => i.answered)).toEqual([true, true, false]);
    expect(r.items[1]?.misconceptionId).toBe('M1');
  });
  it('treats unparseable text as not answered, not wrong', () => {
    expect(scoreExam(items, keys, { a: 'banana' }).items[0]).toMatchObject({
      answered: false,
      correct: false,
    });
  });
  it('formats the clock', () => {
    expect(formatClock(605)).toBe('10:05');
    expect(formatClock(-4)).toBe('0:00');
  });
});

let dbCounter = 0;
async function newStore() {
  void indexedDB;
  return new LocalStore(await openAppDb(`test-${(dbCounter += 1)}`));
}
const evidence = (seq: number, over: Partial<LocalEvidence> = {}): LocalEvidence => ({
  evidenceId: crypto.randomUUID(),
  deviceId: crypto.randomUUID(),
  deviceSeq: seq,
  itemId: 'Q1.1',
  packVersion: '1',
  mode: 'practise',
  response: 'a',
  assisted: false,
  guessed: false,
  presentedAt: new Date(Date.now() - 20_000).toISOString(),
  activeMs: 20_000,
  answeredAt: new Date().toISOString(),
  correct: true,
  misconceptionId: null,
  synced: 0,
  ...over,
});
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('offline outbox', () => {
  it('keeps device sequence numbers monotonic', async () => {
    const s = await newStore();
    expect([await s.nextSeq(), await s.nextSeq(), await s.nextSeq()]).toEqual([0, 1, 2]);
  });

  it('uploads queued evidence in order, marks it synced, and strips local-only fields', async () => {
    const s = await newStore();
    for (let i = 0; i < 3; i += 1) await s.addEvidence(evidence(i));
    const bodies: { records: Record<string, unknown>[] }[] = [];
    const fetchFn = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      bodies.push(body);
      return jsonResponse({
        batchId: 'b',
        receivedAt: new Date().toISOString(),
        results: body.records.map((r: { evidenceId: string }) => ({
          evidenceId: r.evidenceId,
          status: 'accepted',
        })),
      });
    });
    const api = new ApiClient(() => 'tok', fetchFn as unknown as typeof fetch);
    expect(await syncOutbox(s, api)).toBe('synced');
    expect(bodies[0]?.records.map((r) => r['deviceSeq'])).toEqual([0, 1, 2]);
    expect(bodies[0]?.records[0]).not.toHaveProperty('correct');
    expect(bodies[0]?.records[0]).not.toHaveProperty('synced');
    expect(await s.unsynced(10)).toHaveLength(0);
    expect(await syncOutbox(s, api)).toBe('nothing');
  });

  it('keeps evidence queued while offline and retries later', async () => {
    const s = await newStore();
    await s.addEvidence(evidence(0));
    const failing = new ApiClient(() => 'tok', (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch);
    expect(await syncOutbox(s, failing)).toBe('offline');
    expect(await s.unsynced(10)).toHaveLength(1);
    const fetchFn = async (_u: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      return jsonResponse({
        batchId: 'b',
        receivedAt: new Date().toISOString(),
        results: body.records.map((r: { evidenceId: string }) => ({
          evidenceId: r.evidenceId,
          status: 'duplicate',
        })),
      });
    };
    expect(
      await syncOutbox(s, new ApiClient(() => 'tok', fetchFn as unknown as typeof fetch)),
    ).toBe('synced');
    expect(await s.unsynced(10)).toHaveLength(0);
  });

  it('reports an expired session without losing data, and parks rejected records', async () => {
    const s = await newStore();
    await s.addEvidence(evidence(0));
    const unauthorised = new ApiClient(() => 'tok', (async () =>
      jsonResponse({}, 401)) as unknown as typeof fetch);
    expect(await syncOutbox(s, unauthorised)).toBe('unauthorised');
    expect(await s.unsynced(10)).toHaveLength(1);
    const rejecting = async (_u: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      return jsonResponse({
        batchId: 'b',
        receivedAt: new Date().toISOString(),
        results: body.records.map((r: { evidenceId: string }) => ({
          evidenceId: r.evidenceId,
          status: 'rejected_malformed',
          reasonCode: 'unknown_item',
        })),
      });
    };
    await syncOutbox(s, new ApiClient(() => 'tok', rejecting as unknown as typeof fetch));
    const all = await s.allEvidence();
    expect(all[0]).toMatchObject({ synced: 1, rejectedReason: 'unknown_item' });
  });

  it('re-queues everything for a new profile', async () => {
    const s = await newStore();
    await s.addEvidence(evidence(0, { synced: 1 }));
    await s.markAllUnsynced();
    expect(await s.unsynced(10)).toHaveLength(1);
  });

  it('keeps a retryable unknown_item queued, parks a permanent one, and does not loop', async () => {
    const s = await newStore();
    await s.addEvidence(evidence(0));
    await s.addEvidence(evidence(1));
    const [first, second] = await s.allEvidence();
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      return jsonResponse({
        batchId: 'b',
        receivedAt: new Date().toISOString(),
        results: [
          { evidenceId: first!.evidenceId, status: 'unknown_item', retryable: true },
          { evidenceId: second!.evidenceId, status: 'unknown_item', retryable: false },
        ],
      });
    };
    const api = new ApiClient(() => 'tok', fetchFn as unknown as typeof fetch);
    await syncOutbox(s, api);
    expect(calls).toBeLessThan(5);
    const left = await s.unsynced(10);
    expect(left.map((e) => e.evidenceId)).toEqual([first!.evidenceId]);
    const parked = (await s.allEvidence()).find((e) => e.evidenceId === second!.evidenceId);
    expect(parked).toMatchObject({ synced: 1, rejectedReason: 'unknown_item' });
  });

  it('sends the bearer token and surfaces HTTP errors', async () => {
    const seen: string[] = [];
    const fetchFn = async (_u: RequestInfo | URL, init?: RequestInit) => {
      seen.push((init?.headers as Record<string, string>)['authorization'] ?? '');
      return jsonResponse({}, 500);
    };
    await expect(
      new ApiClient(() => 'abc', fetchFn as unknown as typeof fetch).progress(),
    ).rejects.toBeInstanceOf(ApiError);
    expect(seen).toEqual(['Bearer abc']);
  });
});

import { lessonSteps, parseExample } from '../src/lib/lesson';
import { PackUnit } from '@chordially/contracts';
import { file as packFile } from './fake-network';

describe('lesson model', () => {
  const unit = PackUnit.parse(packFile('unit'));
  it('orders steps as teaching, worked examples (your turn last), slips, checks, then the summary', () => {
    const lesson = unit.lessons.find((l) => l.objectiveId === 'QE2')!;
    const steps = lessonSteps(lesson);
    const kinds = steps.map((s) => s.kind);
    expect(kinds.at(-1)).toBe('section');
    expect(steps.at(-1)?.title).toBe('Summary');
    expect(kinds.lastIndexOf('example')).toBeLessThan(kinds.indexOf('watch'));
    expect(kinds.indexOf('watch')).toBeLessThan(kinds.indexOf('check'));
    const examples = steps.filter((s) => s.kind === 'example');
    expect(examples.at(-1)?.title).toMatch(/^Your turn/);
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
  });
  it('splits a worked solution into statement, numbered steps and the rest', () => {
    const parsed = parseExample(
      '<p>Solve it.</p><ol><li>One</li><li>Two <b>x</b></li></ol><p>So done.</p>',
    );
    expect(parsed).toEqual({
      statement: '<p>Solve it.</p>',
      steps: ['One', 'Two <b>x</b>'],
      conclusion: '<p>So done.</p>',
    });
    expect(parseExample('<p>No list</p>').steps).toEqual(['<p>No list</p>']);
  });
});
