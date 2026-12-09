import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaStore } from '../src/store/prisma.store';
import type { NewEvidence } from '../src/store/store';

const url = process.env['TEST_DATABASE_URL'];
const suite = url ? describe : describe.skip;

const ev = (over: Partial<NewEvidence> = {}): NewEvidence => ({
  evidenceId: randomUUID(),
  deviceId: randomUUID(),
  deviceSeq: 0,
  itemId: 'Q1.1',
  packVersion: '1',
  mode: 'practise',
  response: 'a',
  correct: true,
  misconceptionId: null,
  trust: 'P',
  assisted: false,
  guessed: false,
  claimedAt: new Date(),
  ...over,
});

suite('PrismaStore (PostgreSQL)', () => {
  // Built in beforeAll: a skipped suite still runs this callback, and there is no URL then.
  let store: PrismaStore;
  beforeAll(() => {
    store = new PrismaStore(url as string);
  });
  afterAll(async () => {
    await store.onModuleDestroy();
  });

  it('stores a profile and reports existence', async () => {
    const id = randomUUID();
    await store.createProfile(id, randomUUID());
    expect(await store.profileExists(id)).toBe(true);
    expect(await store.profileExists(randomUUID())).toBe(false);
    await store.ping();
  });

  it('appends evidence with increasing ingest order and one batch sequence per upload', async () => {
    const profile = randomUUID();
    await store.createProfile(profile, randomUUID());
    const first = [ev(), ev()];
    const second = [ev()];
    await store.ingest(profile, randomUUID(), first, new Date());
    await store.ingest(profile, randomUUID(), second, new Date());
    const rows = await store.listEvidence(profile);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.ingestSeq)).toEqual(
      [...rows.map((r) => r.ingestSeq)].sort((a, b) => a - b),
    );
    expect(rows[0]!.batchSeq).toBe(rows[1]!.batchSeq);
    expect(rows[2]!.batchSeq).toBeGreaterThan(rows[1]!.batchSeq);
  });

  it('treats a retry as duplicate and another profile as a conflict', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await store.createProfile(a, randomUUID());
    await store.createProfile(b, randomUUID());
    const record = ev();
    expect((await store.ingest(a, randomUUID(), [record], new Date())).inserted).toEqual([
      record.evidenceId,
    ]);
    expect((await store.ingest(a, randomUUID(), [record], new Date())).duplicates).toEqual([
      record.evidenceId,
    ]);
    expect((await store.ingest(b, randomUUID(), [record], new Date())).conflicts).toEqual([
      record.evidenceId,
    ]);
    expect(await store.listEvidence(a)).toHaveLength(1);
    expect(await store.listEvidence(b)).toHaveLength(0);
  });
});
