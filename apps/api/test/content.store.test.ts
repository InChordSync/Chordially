import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryContentStore } from '../src/lifecycle/memory.content.store';
import { PrismaContentStore } from '../src/lifecycle/prisma.content.store';
import type {
  ContentStore,
  ReleaseRecord,
  VersionEvidence,
  VersionRecord,
} from '../src/lifecycle/content.store';
import type { NewAudit } from '../src/platform/platform.store';

const url = process.env['TEST_DATABASE_URL'];
const audit = (action = 'test'): NewAudit => ({
  at: new Date(),
  actorType: 'staff',
  actorId: 'a',
  action,
  targetType: 't',
  targetId: 'x',
  reason: null,
  metadata: {},
});
const release = (v: VersionRecord, sequence: number): ReleaseRecord => ({
  id: randomUUID(),
  subjectId: v.subjectId,
  unitId: v.unitId,
  versionId: v.id,
  contentHash: 'h',
  sequence,
  restoresReleaseId: null,
  createdAt: new Date(),
  createdBy: 'p',
  withdrawnAt: null,
});
const version = (over: Partial<VersionRecord> = {}): VersionRecord => ({
  id: randomUUID(),
  subjectId: `s-${randomUUID().slice(0, 8)}`,
  unitId: 'u',
  label: '1',
  state: 'draft',
  contentHash: 'h',
  source: { a: [1, 2] },
  validation: { ok: true, problems: [] },
  authorId: 'a',
  createdAt: new Date(),
  submittedAt: null,
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  publishedBy: null,
  publishedAt: null,
  withdrawnBy: null,
  withdrawnAt: null,
  ...over,
});

function contract(
  name: string,
  make: () => ContentStore,
  enabled: boolean,
  close?: () => Promise<void>,
) {
  (enabled ? describe : describe.skip)(`ContentStore contract: ${name}`, () => {
    // Built in beforeAll: a skipped suite still runs this callback, and there is no database URL then.
    let store: ContentStore;
    beforeAll(() => {
      store = make();
    });
    afterAll(async () => {
      await close?.();
    });

    it('stores a version with its source and validation intact', async () => {
      const v = version();
      await store.createVersion(v, audit());
      const got = await store.getVersion(v.id);
      expect(got?.source).toEqual({ a: [1, 2] });
      expect(got?.validation).toEqual({ ok: true, problems: [] });
      expect((await store.listVersions(v.subjectId)).map((x) => x.id)).toEqual([v.id]);
    });
    it('changes state only from the expected state, so two racing actors cannot both win', async () => {
      const v = version();
      await store.createVersion(v, audit());
      const results = await Promise.all([
        store.transition(
          v.id,
          'draft',
          'in_review',
          { submittedAt: new Date() },
          { audits: [audit()] },
        ),
        store.transition(
          v.id,
          'draft',
          'in_review',
          { submittedAt: new Date() },
          { audits: [audit()] },
        ),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await store.transition(v.id, 'draft', 'approved', {}, { audits: [audit()] })).toBe(
        false,
      );
      expect((await store.getVersion(v.id))?.state).toBe('in_review');
    });
    it('keeps blind solves and notes per version', async () => {
      const v = version();
      await store.createVersion(v, audit());
      await store.addBlindSolve(
        {
          id: randomUUID(),
          versionId: v.id,
          solverId: 'r',
          contentHash: 'h',
          createdAt: new Date(),
          total: 3,
          matched: 2,
          covered: 3,
          required: 3,
          mismatchedItemIds: ['Q1'],
        },
        audit(),
      );
      await store.addNote(
        {
          id: randomUUID(),
          versionId: v.id,
          authorId: 'r',
          source: 'ai',
          text: 'x',
          createdAt: new Date(),
        },
        audit(),
      );
      expect((await store.listBlindSolves(v.id))[0]).toMatchObject({
        matched: 2,
        mismatchedItemIds: ['Q1'],
      });
      expect((await store.listNotes(v.id))[0]?.source).toBe('ai');
    });
    it('limits blind-solve attempts atomically, per solver and version, under concurrency', async () => {
      const v = version({ state: 'in_review' });
      await store.createVersion(v, audit());
      const solve = (solverId: string) => ({
        id: randomUUID(),
        versionId: v.id,
        solverId,
        contentHash: 'h',
        createdAt: new Date(),
        total: 1,
        matched: 0,
        covered: 1,
        required: 1,
        mismatchedItemIds: ['Q1'],
      });
      const results = await Promise.all(
        Array.from({ length: 14 }, () => store.addBlindSolve(solve('r1'), audit(), 5)),
      );
      expect(results.filter(Boolean)).toHaveLength(5);
      expect((await store.listBlindSolves(v.id)).filter((s) => s.solverId === 'r1')).toHaveLength(
        5,
      );
      // Another solver has their own five, and a call without a limit still records.
      const other = await Promise.all(
        Array.from({ length: 7 }, () => store.addBlindSolve(solve('r2'), audit(), 5)),
      );
      expect(other.filter(Boolean)).toHaveLength(5);
      expect(await store.addBlindSolve(solve('r3'), audit())).toBe(true);
      expect(await store.addBlindSolve(solve('r1'), audit(), 5)).toBe(false);
    });
    it('stores one review per reviewer and version, submits it once, and freezes findings after', async () => {
      const v = version({ state: 'in_review' });
      await store.createVersion(v, audit());
      const rec = (reviewerId: string) => ({
        id: randomUUID(),
        versionId: v.id,
        reviewerId,
        contentHash: 'h',
        status: 'in_progress' as const,
        outcome: null,
        startedAt: new Date(),
        submittedAt: null,
      });
      const first = await store.startReview(rec('r1'), audit('review.started'));
      expect(first.created).toBe(true);
      const again = await store.startReview(rec('r1'), audit('review.started'));
      expect(again).toMatchObject({ created: false, review: { id: first.review.id } });
      expect((await store.startReview(rec('r2'), audit())).created).toBe(true);
      expect(await store.listReviews(v.id)).toHaveLength(2);

      const finding = {
        id: randomUUID(),
        versionId: v.id,
        reviewerId: 'r1',
        locationKind: 'item' as const,
        locationId: 'Q1',
        category: 'accuracy' as const,
        severity: 'major' as const,
        text: 'note',
        visibility: 'internal' as const,
        resolved: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await store.addFinding(finding, audit());
      expect(await store.updateFinding(finding.id, { resolved: true }, new Date(), audit())).toBe(
        true,
      );
      expect((await store.listFindings(v.id))[0]).toMatchObject({
        resolved: true,
        visibility: 'internal',
        reviewerId: 'r1',
      });
      expect(await store.submitReview(first.review.id, 'clean', new Date(), audit())).toBe(true);
      expect(await store.submitReview(first.review.id, 'clean', new Date(), audit())).toBe(false);
      expect(await store.updateFinding(finding.id, { text: 'late' }, new Date(), audit())).toBe(
        false,
      );
      expect((await store.listFindings(v.id))[0]?.text).toBe('note');
      const stored = (await store.listReviews(v.id)).find((r) => r.reviewerId === 'r1');
      expect(stored).toMatchObject({ status: 'submitted', outcome: 'clean' });
    });
    it('publishes atomically: state, release and pointer commit together', async () => {
      const v = version({ state: 'approved' });
      await store.createVersion(v, audit());
      const rel = release(v, 1);
      const ok = await store.transition(
        v.id,
        'approved',
        'published',
        { publishedBy: 'p', publishedAt: new Date() },
        {
          release: rel,
          pointers: [
            {
              subjectId: v.subjectId,
              unitId: 'u',
              environment: 'staging',
              releaseId: rel.id,
              updatedAt: new Date(),
              updatedBy: 'p',
            },
          ],
          audits: [audit('content.version.publish')],
        },
      );
      expect(ok).toBe(true);
      expect((await store.getPointer(v.subjectId, 'u', 'staging'))?.releaseId).toBe(rel.id);
      expect(await store.getPointer(v.subjectId, 'u', 'production')).toBeUndefined();
      expect((await store.listReleases(v.subjectId))[0]).toMatchObject({
        sequence: 1,
        restoresReleaseId: null,
      });
    });
    it('a release sequence can be used once per unit, and a refused change leaves nothing behind', async () => {
      const v = version({ state: 'approved' });
      await store.createVersion(v, audit());
      await store.applyReleaseChange({ release: release(v, 1), pointers: [], audits: [audit()] });
      await expect(
        store.transition(
          v.id,
          'approved',
          'published',
          {},
          { release: release(v, 1), pointers: [], audits: [audit()] },
        ),
      ).rejects.toThrow();
      expect((await store.getVersion(v.id))?.state).toBe('approved');
      expect(await store.listReleases(v.subjectId)).toHaveLength(1);
    });
    it('withdraws releases and moves pointers in one change', async () => {
      const v = version();
      await store.createVersion(v, audit());
      const rel = release(v, 1);
      await store.applyReleaseChange({
        release: rel,
        pointers: [
          {
            subjectId: v.subjectId,
            unitId: 'u',
            environment: 'production',
            releaseId: rel.id,
            updatedAt: new Date(),
            updatedBy: 'p',
          },
        ],
        audits: [audit()],
      });
      await store.applyReleaseChange({
        withdrawReleaseIds: { ids: [rel.id], at: new Date() },
        pointers: [
          {
            subjectId: v.subjectId,
            unitId: 'u',
            environment: 'production',
            releaseId: null,
            updatedAt: new Date(),
            updatedBy: 'p',
          },
        ],
        audits: [audit()],
      });
      expect((await store.getRelease(rel.id))?.withdrawnAt).toBeInstanceOf(Date);
      expect((await store.getPointer(v.subjectId, 'u', 'production'))?.releaseId).toBeNull();
    });

    describe('evidence guards (L1.4)', () => {
      const review = (versionId: string, reviewerId: string) => ({
        id: randomUUID(),
        versionId,
        reviewerId,
        contentHash: 'h',
        status: 'in_progress' as const,
        outcome: null,
        startedAt: new Date(),
        submittedAt: null,
      });
      const finding = (versionId: string, reviewerId: string) => ({
        id: randomUUID(),
        versionId,
        reviewerId,
        locationKind: 'item' as const,
        locationId: 'Q1',
        category: 'accuracy' as const,
        severity: 'blocking' as const,
        text: 'guarded',
        visibility: 'author' as const,
        resolved: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const refuse = () => {
        throw new Error('refused by guard');
      };

      it('gives a guard the version’s own evidence only, read with the write', async () => {
        const v = version({ state: 'in_review' });
        const other = version({ state: 'in_review', subjectId: v.subjectId });
        await store.createVersion(v, audit());
        await store.createVersion(other, audit());
        const r = await store.startReview(review(v.id, 'r1'), audit());
        await store.startReview(review(other.id, 'r1'), audit());
        await store.addFinding(finding(v.id, 'r1'), audit());
        await store.addFinding(finding(other.id, 'r1'), audit());
        await store.submitReview(r.review.id, 'changes_requested', new Date(), audit());
        let seen: VersionEvidence | undefined;
        expect(
          await store.transition(
            v.id,
            'in_review',
            'approved',
            {},
            { audits: [audit()] },
            (e) => (seen = e),
          ),
        ).toBe(true);
        expect(seen?.version).toMatchObject({ id: v.id, state: 'in_review' });
        expect(seen?.reviews.map((x) => [x.versionId, x.status])).toEqual([[v.id, 'submitted']]);
        expect(seen?.findings.map((f) => f.versionId)).toEqual([v.id]);
      });

      it('a refusing guard leaves no state change, release, pointer, review or finding behind', async () => {
        const v = version({ state: 'approved' });
        await store.createVersion(v, audit());
        await expect(
          store.transition(
            v.id,
            'approved',
            'published',
            { publishedBy: 'p', publishedAt: new Date() },
            {
              release: release(v, 1),
              pointers: [
                {
                  subjectId: v.subjectId,
                  unitId: 'u',
                  environment: 'staging',
                  releaseId: null,
                  updatedAt: new Date(),
                  updatedBy: 'p',
                },
              ],
              audits: [audit()],
            },
            refuse,
          ),
        ).rejects.toThrow('refused by guard');
        expect((await store.getVersion(v.id))?.state).toBe('approved');
        expect(await store.listReleases(v.subjectId)).toEqual([]);
        expect(await store.getPointer(v.subjectId, 'u', 'staging')).toBeUndefined();

        const w = version({ state: 'in_review' });
        await store.createVersion(w, audit());
        const r = await store.startReview(review(w.id, 'r1'), audit());
        const f = finding(w.id, 'r1');
        await expect(store.addFinding(f, audit(), refuse)).rejects.toThrow('refused by guard');
        expect(await store.listFindings(w.id)).toEqual([]);
        await store.addFinding(f, audit());
        await expect(
          store.updateFinding(f.id, { resolved: true }, new Date(), audit(), refuse),
        ).rejects.toThrow('refused by guard');
        expect((await store.listFindings(w.id))[0]?.resolved).toBe(false);
        await expect(
          store.submitReview(r.review.id, 'clean', new Date(), audit(), refuse),
        ).rejects.toThrow('refused by guard');
        expect((await store.listReviews(w.id))[0]).toMatchObject({
          status: 'in_progress',
          outcome: null,
        });
      });
    });
  });
}

let prisma: PrismaContentStore | undefined;
contract('memory', () => new MemoryContentStore(), true);
contract(
  'postgres',
  () => (prisma = new PrismaContentStore(url as string)),
  !!url,
  async () => {
    await prisma?.onModuleDestroy();
  },
);
