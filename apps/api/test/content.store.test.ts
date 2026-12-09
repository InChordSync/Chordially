import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryContentStore } from '../src/lifecycle/memory.content.store';
import { PrismaContentStore } from '../src/lifecycle/prisma.content.store';
import type { ContentStore, VersionRecord } from '../src/lifecycle/content.store';

const url = process.env['TEST_DATABASE_URL'];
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
      await store.createVersion(v);
      const got = await store.getVersion(v.id);
      expect(got?.source).toEqual({ a: [1, 2] });
      expect(got?.validation).toEqual({ ok: true, problems: [] });
      expect((await store.listVersions(v.subjectId)).map((x) => x.id)).toEqual([v.id]);
    });
    it('changes state only from the expected state, so two racing actors cannot both win', async () => {
      const v = version();
      await store.createVersion(v);
      const results = await Promise.all([
        store.transition(v.id, 'draft', 'in_review', { submittedAt: new Date() }),
        store.transition(v.id, 'draft', 'in_review', { submittedAt: new Date() }),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await store.transition(v.id, 'draft', 'approved', {})).toBe(false);
      expect((await store.getVersion(v.id))?.state).toBe('in_review');
    });
    it('keeps blind solves and notes per version', async () => {
      const v = version();
      await store.createVersion(v);
      await store.addBlindSolve({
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
      });
      await store.addNote({
        id: randomUUID(),
        versionId: v.id,
        authorId: 'r',
        source: 'ai',
        text: 'x',
        createdAt: new Date(),
      });
      expect((await store.listBlindSolves(v.id))[0]).toMatchObject({
        matched: 2,
        mismatchedItemIds: ['Q1'],
      });
      expect((await store.listNotes(v.id))[0]?.source).toBe('ai');
    });
    it('records releases and moves a unit pointer', async () => {
      const v = version();
      await store.createVersion(v);
      const rel = {
        id: randomUUID(),
        subjectId: v.subjectId,
        unitId: 'u',
        versionId: v.id,
        contentHash: 'h',
        createdAt: new Date(),
        createdBy: 'p',
        withdrawnAt: null,
      };
      await store.createRelease(rel);
      await store.setPointer({
        subjectId: v.subjectId,
        unitId: 'u',
        releaseId: rel.id,
        updatedAt: new Date(),
        updatedBy: 'p',
      });
      await store.setPointer({
        subjectId: v.subjectId,
        unitId: 'u',
        releaseId: null,
        updatedAt: new Date(),
        updatedBy: 'p',
      });
      expect((await store.getPointer(v.subjectId, 'u'))?.releaseId).toBeNull();
      await store.withdrawRelease(rel.id, new Date());
      expect((await store.getRelease(rel.id))?.withdrawnAt).toBeInstanceOf(Date);
      expect(await store.listReleases(v.subjectId)).toHaveLength(1);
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
