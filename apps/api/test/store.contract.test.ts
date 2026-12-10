import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store/memory.store';
import { PrismaStore } from '../src/store/prisma.store';
import type { NewRecord, Store, VerificationRow } from '../src/store/store';

const url = process.env['TEST_DATABASE_URL'];

const verification = (over: Partial<VerificationRow> = {}): VerificationRow => ({
  rulesVersion: 'evidence-rules-1',
  verifiedAt: new Date(),
  trustLevel: 'P',
  status: 'eligible',
  reasons: [],
  lowerBound: new Date(Date.now() - 1000),
  upperBound: new Date(),
  ...over,
});
const rec = (over: Partial<NewRecord['evidence']> = {}): NewRecord => ({
  evidence: {
    evidenceId: randomUUID(),
    payloadHash: randomUUID(),
    deviceId: randomUUID(),
    deviceSeq: 0,
    itemId: 'Q1.1',
    packVersion: '1',
    releaseId: null,
    mode: 'practise',
    response: 'a',
    presentedAt: new Date(),
    claimedAt: new Date(),
    activeMs: 1000,
    deviceNow: null,
    assisted: false,
    guessed: false,
    clientMark: null,
    correct: true,
    misconceptionId: null,
    ...over,
  },
  verification: verification(),
});

/** The same contract is asserted against the in-memory and the PostgreSQL store, so they cannot drift apart. */
function contract(name: string, make: () => Store, enabled: boolean, close?: () => Promise<void>) {
  (enabled ? describe : describe.skip)(`Store contract: ${name}`, () => {
    afterAll(async () => {
      await close?.();
    });
    const store = () => stores.get(name) ?? (stores.set(name, make()), stores.get(name) as Store);

    it('registers a profile and its device', async () => {
      const profile = randomUUID();
      const device = randomUUID();
      await store().createProfile(profile, device);
      expect(await store().profileExists(profile)).toBe(true);
      expect(await store().profileExists(randomUUID())).toBe(false);
      expect(await store().deviceRegisteredAt(profile, device)).toBeInstanceOf(Date);
      expect(await store().deviceRegisteredAt(profile, randomUUID())).toBeUndefined();
      await store().ping();
    });

    it('appends evidence in acceptance order, one batch sequence per upload', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      await store().ingest(profile, randomUUID(), [rec(), rec()], new Date());
      await store().ingest(profile, randomUUID(), [rec()], new Date());
      const rows = await store().listEvidence(profile);
      expect(rows).toHaveLength(3);
      expect(rows.map((r) => r.ingestSeq)).toEqual(
        [...rows.map((r) => r.ingestSeq)].sort((a, b) => a - b),
      );
      expect(rows[0]?.batchSeq).toBe(rows[1]?.batchSeq);
      expect(rows[2]?.batchSeq).toBeGreaterThan(rows[1]?.batchSeq ?? 0);
    });

    it('simultaneous uploads of one record store it once and report the rest as duplicates, never an error', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      const r = rec();
      const outcomes = await Promise.all(
        Array.from({ length: 40 }, () => store().ingest(profile, randomUUID(), [r], new Date())),
      );
      expect(outcomes.flatMap((o) => o.inserted)).toEqual([r.evidence.evidenceId]);
      expect(outcomes.flatMap((o) => o.duplicates)).toHaveLength(39);
      expect(outcomes.flatMap((o) => o.conflicts)).toEqual([]);
      expect(await store().listEvidence(profile)).toHaveLength(1);
    });

    it('tells a retry from a conflict by payload hash, and keeps the original', async () => {
      const a = randomUUID();
      const b = randomUUID();
      await store().createProfile(a, randomUUID());
      await store().createProfile(b, randomUUID());
      const original = rec({ payloadHash: 'h1' });
      expect((await store().ingest(a, randomUUID(), [original], new Date())).inserted).toEqual([
        original.evidence.evidenceId,
      ]);
      expect((await store().ingest(a, randomUUID(), [original], new Date())).duplicates).toEqual([
        original.evidence.evidenceId,
      ]);
      const changed = {
        ...original,
        evidence: { ...original.evidence, payloadHash: 'h2', response: 'b' },
      };
      expect((await store().ingest(a, randomUUID(), [changed], new Date())).conflicts).toEqual([
        original.evidence.evidenceId,
      ]);
      expect((await store().ingest(b, randomUUID(), [original], new Date())).conflicts).toEqual([
        original.evidence.evidenceId,
      ]);
      const kept = await store().listEvidence(a);
      expect(kept).toHaveLength(1);
      expect(kept[0]?.response).toBe('a');
      expect(await store().listEvidence(b)).toHaveLength(0);
    });

    it('keeps verification append-only: the latest row is effective, history is retained', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      const r = rec();
      await store().ingest(profile, randomUUID(), [r], new Date());
      await store().appendVerification(
        r.evidence.evidenceId,
        verification({ trustLevel: 'X', status: 'held', reasons: ['held_anomaly'] }),
      );
      await store().appendVerification(
        r.evidence.evidenceId,
        verification({ trustLevel: 'L', status: 'eligible', reasons: [] }),
      );
      const [row] = await store().listEvidence(profile);
      expect(row?.verification).toMatchObject({ trustLevel: 'L', status: 'eligible' });
    });

    it('counts recent evidence for anomaly detection', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      await store().ingest(profile, randomUUID(), [rec(), rec(), rec()], new Date());
      expect(await store().countEvidenceSince(profile, new Date(Date.now() - 60_000))).toBe(3);
      expect(await store().countEvidenceSince(profile, new Date(Date.now() + 60_000))).toBe(0);
    });

    it('records an experiment exposure once per profile and experiment', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      expect(await store().recordExposure(profile, 'x', 'control', new Date())).toBe(true);
      expect(await store().recordExposure(profile, 'x', 'other', new Date())).toBe(false);
      expect(await store().recordExposure(profile, 'y', 'control', new Date())).toBe(true);
      expect(
        (await store().listExposures(profile)).map((e) => `${e.experimentKey}:${e.variant}`),
      ).toEqual(['x:control', 'y:control']);
    });

    it('logs state transitions append-only and reports the last state per objective', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      const row = (from: 'not_started' | 'learning', to: 'learning' | 'practising') => ({
        objectiveId: 'QE1',
        fromState: from,
        toState: to,
        reasonCode: 'x',
        trigger: 'ingest',
        paramsVersion: 'p',
        at: new Date(),
      });
      await store().appendTransitions(profile, [row('not_started', 'learning')]);
      await store().appendTransitions(profile, [row('learning', 'practising')]);
      expect((await store().lastStates(profile)).get('QE1')).toBe('practising');
      expect(await store().listTransitions(profile)).toHaveLength(2);
    });
  });
}

const stores = new Map<string, Store>();
contract('memory', () => new MemoryStore(), true);
let prisma: PrismaStore | undefined;
contract(
  'postgres',
  () => (prisma = new PrismaStore(url as string)),
  !!url,
  async () => {
    await prisma?.onModuleDestroy();
  },
);
