import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staffKit } from './staff-kit';
import { FakeClock, UNIT_DIR, correctResponse, items as publicItems, startApp } from './helpers';

const url = process.env['TEST_DATABASE_URL'];
const base = '/v1/studio/subjects/mathematics';
const read = (f: string) => JSON.parse(readFileSync(join(UNIT_DIR, f), 'utf8'));
const golden = (label: string) => ({
  unit: { ...read('unit.json'), packVersion: label },
  items: read('items.json'),
  lessons: read('lessons.json'),
  workedExamples: read('worked-examples.json'),
  misconceptions: read('misconceptions.json'),
});
const answers = () =>
  Object.fromEntries(
    publicItems.filter((i) => i.bank === 'main').map((i) => [i.id, correctResponse(i.id)]),
  );

/** Approval revocation on real PostgreSQL: one transition, its audit entry in the same transaction, and no race. */
(url ? describe : describe.skip)('approval revocation on PostgreSQL', () => {
  const run = randomUUID().slice(0, 8);
  const admin = { email: `rvadmin-${run}@chordially.test`, password: 'correct-horse-battery' };
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let kit: ReturnType<typeof staffKit>;
  let db: PrismaClient;
  let t: Record<'admin' | 'author' | 'reviewer' | 'editor' | 'editor2', string>;
  let ids: Record<'author' | 'editor2', string>;

  beforeAll(async () => {
    const clock = new FakeClock(new Date());
    ctx = await startApp(
      {
        STORE: 'prisma',
        DATABASE_URL: url as string,
        BOOTSTRAP_ADMIN_EMAIL: admin.email,
        BOOTSTRAP_ADMIN_PASSWORD: admin.password,
        CONTENT_SEED_DIR: '',
      },
      clock,
    );
    kit = staffKit(() => ctx, clock);
    db = new PrismaClient({ datasources: { db: { url: url as string } } });
    const a = await kit.signIn(admin.email, admin.password);
    const mk = (role: string, n = '') =>
      kit.staffWith(a, `${role}${n}-rv-${run}@chordially.test`, role, 'mathematics');
    const author = await mk('author');
    const editor2 = await mk('editor', '2');
    t = {
      admin: a,
      author: author.token,
      reviewer: (await mk('reviewer')).token,
      editor: (await mk('editor')).token,
      editor2: editor2.token,
    };
    ids = { author: author.id, editor2: editor2.id };
  });
  afterAll(async () => {
    await db?.$disconnect();
    await ctx?.app.close();
  });

  const post = (token: string, path: string, body?: object) =>
    kit.post(`${base}${path}`, token, body);
  const act = (token: string, id: string, action: string) =>
    post(token, `/versions/${id}/${action}`, { reason: `pg ${action}` });
  const audits = (id: string, action: string) =>
    db.auditEvent.count({ where: { targetId: id, action } });
  let n = 0;
  const inReview = async () => {
    const id = (
      await post(t.author, '/versions', {
        source: golden(`8.${n++}.0-${run}`),
        reason: 'pg revoke',
      })
    ).body.id as string;
    expect((await act(t.author, id, 'submit')).status).toBe(200);
    return id;
  };
  const approved = async () => {
    const id = await inReview();
    await post(t.reviewer, `/versions/${id}/review`);
    await post(t.reviewer, `/versions/${id}/blind-solves`, { answers: answers() });
    expect((await post(t.reviewer, `/versions/${id}/review/submit`)).status).toBe(200);
    expect((await act(t.editor, id, 'approve')).status).toBe(200);
    return id;
  };
  /** A pre-L1.4 approval, written as a fixture into this disposable test database: approved with no review. */
  const legacy = async () => {
    const id = await inReview();
    await db.contentVersion.update({
      where: { id },
      data: {
        state: 'approved',
        decidedBy: ids.editor2,
        decidedAt: new Date(),
        decisionReason: 'legacy',
      },
    });
    return id;
  };

  it('concurrent revocations revoke once, with one audit entry', async () => {
    const id = await legacy();
    const res = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        act([t.editor, t.reviewer][i % 2] as string, id, 'revoke-approval'),
      ),
    );
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of res.filter((x) => x.status !== 200)) {
      expect(r.status).toBe(409);
      expect(r.body.title).toBe('invalid_transition:rejected->revoke_approval');
    }
    const v = await db.contentVersion.findUniqueOrThrow({ where: { id } });
    expect(v).toMatchObject({
      state: 'rejected',
      decidedBy: ids.editor2,
      decisionReason: 'legacy',
    });
    expect(await audits(id, 'content.version.revoke_approval')).toBe(1);
    expect(await db.contentRelease.count({ where: { versionId: id } })).toBe(0);
  });

  it('revocation racing publication: exactly one wins, and the loser leaves nothing behind', async () => {
    const versions = await Promise.all(Array.from({ length: 6 }, () => approved()));
    const moves = () => db.auditEvent.count({ where: { action: 'content.pointer.moved' } });
    for (const id of versions) {
      const movesBefore = await moves();
      const [revoked, published] = await Promise.all([
        act(t.editor2, id, 'revoke-approval'),
        act(t.editor, id, 'publish'),
      ]);
      expect([revoked.status, published.status].sort(), id).toEqual([200, 409]);
      const v = await db.contentVersion.findUniqueOrThrow({ where: { id } });
      const releases = await db.contentRelease.count({ where: { versionId: id } });
      if (revoked.status === 200) {
        expect(v.state).toBe('rejected');
        expect(releases).toBe(0);
        expect(await audits(id, 'content.version.publish')).toBe(0);
        expect(await moves()).toBe(movesBefore);
      } else {
        expect(v.state).toBe('published');
        expect(releases).toBe(1);
        expect(revoked.body.title).toBe('invalid_transition:published->revoke_approval');
        expect(await audits(id, 'content.version.revoke_approval')).toBe(0);
        expect(await moves()).toBe(movesBefore + 1);
      }
    }
  });

  it('a refused revocation commits nothing but its refusal entry', async () => {
    const id = await legacy();
    // Make the author of this fixture the would-be revoker: the two-person rule refuses it.
    await db.contentVersion.update({ where: { id }, data: { authorId: ids.editor2 } });
    const before = await db.contentVersion.findUniqueOrThrow({ where: { id } });
    const res = await act(t.editor2, id, 'revoke-approval');
    expect(res.status).toBe(403);
    expect(await db.contentVersion.findUniqueOrThrow({ where: { id } })).toEqual(before);
    expect(await audits(id, 'content.version.revoke_approval')).toBe(0);
    expect(await audits(id, 'content.version.refused')).toBe(1);
  });

  it('the revocation entry is append-only, like every audit entry', async () => {
    const id = await legacy();
    expect((await act(t.editor, id, 'revoke-approval')).status).toBe(200);
    const entry = await db.auditEvent.findFirstOrThrow({
      where: { targetId: id, action: 'content.version.revoke_approval' },
    });
    expect(entry.metadata).toMatchObject({ from: 'approved', to: 'rejected' });
    await expect(
      db.auditEvent.update({ where: { id: entry.id }, data: { reason: 'rewritten' } }),
    ).rejects.toThrow(/append-only/);
    await expect(db.auditEvent.delete({ where: { id: entry.id } })).rejects.toThrow(/append-only/);
    expect((await db.auditEvent.findUniqueOrThrow({ where: { id: entry.id } })).reason).toBe(
      'pg revoke-approval',
    );
  });

  it('a draft based on a revoked version starts over and cannot inherit its approval', async () => {
    const revoked = await legacy();
    expect((await act(t.editor, revoked, 'revoke-approval')).status).toBe(200);
    const created = await post(t.author, '/versions', {
      source: golden(`8.99.0-${run}`),
      reason: 'redo after revocation',
      basedOn: revoked,
    });
    expect(created.status).toBe(201);
    const draft = await db.contentVersion.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(draft).toMatchObject({ state: 'draft', decidedBy: null, decidedAt: null });
    expect(await db.contentReview.count({ where: { versionId: draft.id } })).toBe(0);
    expect((await act(t.author, draft.id, 'submit')).status).toBe(200);
    expect((await act(t.editor, draft.id, 'approve')).body.title).toContain('review_required');
    expect((await act(t.editor, revoked, 'publish')).status).toBe(409);
  });
});
