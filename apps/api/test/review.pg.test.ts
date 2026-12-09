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
const mainIds = publicItems.filter((i) => i.bank === 'main').map((i) => i.id);
const answers = () =>
  Object.fromEntries(
    publicItems.filter((i) => i.bank === 'main').map((i) => [i.id, correctResponse(i.id)]),
  );

/** The review workflow against real PostgreSQL: what is stored, what survives a restart, and what races cannot break. */
(url ? describe : describe.skip)('review workflow on PostgreSQL', () => {
  const run = randomUUID().slice(0, 8);
  const admin = { email: `radmin-${run}@chordially.test`, password: 'correct-horse-battery' };
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let kit: ReturnType<typeof staffKit>;
  let t: { admin: string; author: string; reviewer: string; reviewer2: string };
  const config = () => ({
    STORE: 'prisma',
    DATABASE_URL: url as string,
    BOOTSTRAP_ADMIN_EMAIL: admin.email,
    BOOTSTRAP_ADMIN_PASSWORD: admin.password,
    CONTENT_SEED_DIR: '',
  });

  beforeAll(async () => {
    const clock = new FakeClock();
    ctx = await startApp(config(), clock);
    kit = staffKit(() => ctx, clock);
    const a = await kit.signIn(admin.email, admin.password);
    const mk = async (role: string) =>
      (await kit.staffWith(a, `${role}-${run}@chordially.test`, role, 'mathematics')).token;
    t = {
      admin: a,
      author: await mk('author'),
      reviewer: await mk('reviewer'),
      reviewer2: await mk('sme'),
    };
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  const inReview = async (label: string) => {
    const id = (
      await kit.post(`${base}/versions`, t.author, { source: golden(label), reason: 'pg review' })
    ).body.id as string;
    expect(
      (await kit.post(`${base}/versions/${id}/submit`, t.author, { reason: 'ready now' })).status,
    ).toBe(200);
    return id;
  };
  const post = (token: string, path: string, body?: object) =>
    kit.post(`${base}${path}`, token, body);
  const finding = (over: object = {}) => ({
    locationKind: 'item',
    locationId: 'Q1.1',
    category: 'accuracy',
    severity: 'major',
    text: 'persisted finding',
    visibility: 'author',
    ...over,
  });

  it('persists the review, findings, solve and audit trail against the exact version', async () => {
    const id = await inReview(`rv-${run}-a`);
    const view = (await kit.get(`${base}/versions/${id}/blind-view`, t.reviewer)).body;
    expect(JSON.stringify(view)).not.toContain('correctChoiceId');
    await post(t.reviewer, `/versions/${id}/review`);
    await post(t.reviewer, `/versions/${id}/review/findings`, finding());
    await post(
      t.reviewer,
      `/versions/${id}/review/findings`,
      finding({ visibility: 'internal', text: 'pg private' }),
    );
    await post(t.reviewer, `/versions/${id}/blind-solves`, {
      answers: answers(),
      contentHash: view.contentHash,
    });
    const done = await post(t.reviewer, `/versions/${id}/review/submit`);
    expect(done.body).toMatchObject({ status: 'returned', outcome: 'changes_requested' });

    // A separate database connection sees the stored rows, tied to this exact version and hash.
    const db = new PrismaClient({ datasources: { db: { url: url as string } } });
    try {
      const review = await db.contentReview.findMany({ where: { versionId: id } });
      expect(review).toHaveLength(1);
      expect(review[0]).toMatchObject({ status: 'submitted', contentHash: view.contentHash });
      expect(await db.contentFinding.count({ where: { versionId: id } })).toBe(2);
      const solves = await db.contentBlindSolve.findMany({ where: { versionId: id } });
      expect(solves).toHaveLength(1);
      expect(solves[0]?.contentHash).toBe(view.contentHash);
    } finally {
      await db.$disconnect();
    }
    const mine = (await kit.get(`${base}/versions/${id}/review`, t.reviewer)).body;
    expect(mine).toMatchObject({ status: 'returned', contentHash: view.contentHash });
    expect(mine.solve).toMatchObject({ contentHash: view.contentHash, clean: true });
    expect(mine.findings).toHaveLength(2);
    const fb = (await kit.get(`${base}/versions/${id}/feedback`, t.author)).body;
    expect(fb.reviews[0].findings).toHaveLength(1);
    expect(JSON.stringify(fb)).not.toContain('pg private');

    const log = (await kit.get(`/v1/console/audit?targetId=${id}&limit=100`, t.admin)).body
      .events as {
      action: string;
    }[];
    const actions = log.map((e) => e.action);
    for (const a of [
      'content.review.started',
      'content.review.finding_added',
      'content.blind_solve.recorded',
      'content.review.submitted',
    ])
      expect(actions, a).toContain(a);
    expect(JSON.stringify(log)).not.toContain('pg private');
  });

  it('never accepts more than five simultaneous blind-solve attempts', async () => {
    const id = await inReview(`rv-${run}-f`);
    const wrong = { [mainIds[0] as string]: 'zzz' };
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        post(t.reviewer, `/versions/${id}/blind-solves`, { answers: wrong }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    const refused = results.filter((r) => r.status !== 201);
    expect(refused).toHaveLength(7);
    for (const r of refused) {
      expect(r.status).toBe(409);
      expect(r.body.title).toBe('blind_solve_attempts_exhausted');
    }
    const db = new PrismaClient({ datasources: { db: { url: url as string } } });
    try {
      expect(await db.contentBlindSolve.count({ where: { versionId: id } })).toBe(5);
      expect(
        await db.auditEvent.count({
          where: { targetId: id, action: 'content.blind_solve.recorded' },
        }),
      ).toBe(5);
    } finally {
      await db.$disconnect();
    }
    // A different reviewer is unaffected.
    expect(
      (await post(t.reviewer2, `/versions/${id}/blind-solves`, { answers: wrong })).status,
    ).toBe(201);
  });

  it('a repeated or concurrent start leaves one review and one audit entry', async () => {
    const id = await inReview(`rv-${run}-b`);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => post(t.reviewer, `/versions/${id}/review`)),
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(new Set(results.map((r) => r.body.startedAt)).size).toBe(1);
    const log = (await kit.get(`/v1/console/audit?targetId=${id}&limit=100`, t.admin)).body
      .events as {
      action: string;
    }[];
    expect(log.filter((e) => e.action === 'content.review.started')).toHaveLength(1);
  });

  it('concurrent submissions submit once, and findings are frozen afterwards', async () => {
    const id = await inReview(`rv-${run}-c`);
    await post(t.reviewer, `/versions/${id}/review`);
    await post(t.reviewer, `/versions/${id}/blind-solves`, { answers: answers() });
    const res = await Promise.all(
      Array.from({ length: 4 }, () => post(t.reviewer, `/versions/${id}/review/submit`)),
    );
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    expect(res.filter((r) => r.status === 409)).toHaveLength(3);
    const log = (await kit.get(`/v1/console/audit?targetId=${id}&limit=100`, t.admin)).body
      .events as {
      action: string;
    }[];
    expect(log.filter((e) => e.action === 'content.review.submitted')).toHaveLength(1);
    expect((await post(t.reviewer, `/versions/${id}/review/findings`, finding())).status).toBe(409);
  });

  it('keeps each reviewer’s review and private notes separate for the same version', async () => {
    const id = await inReview(`rv-${run}-d`);
    await Promise.all([
      post(t.reviewer, `/versions/${id}/review`),
      post(t.reviewer2, `/versions/${id}/review`),
    ]);
    await post(
      t.reviewer,
      `/versions/${id}/review/findings`,
      finding({ visibility: 'internal', text: 'mine only' }),
    );
    const other = (await kit.get(`${base}/versions/${id}/review`, t.reviewer2)).body;
    expect(other.findings).toEqual([]);
    const queue = (await kit.get(`${base}/review-queue`, t.reviewer2)).body.reviews as {
      id: string;
      review: string;
    }[];
    expect(queue.find((q) => q.id === id)?.review).toBe('in_progress');
  });

  it('an unrelated author cannot be their own reviewer, and nothing is stored for the attempt', async () => {
    const id = await inReview(`rv-${run}-e`);
    expect((await post(t.author, `/versions/${id}/review`)).status).toBe(403);
    const log = (await kit.get(`/v1/console/audit?targetId=${id}&limit=100`, t.admin)).body
      .events as {
      action: string;
    }[];
    expect(log.some((e) => e.action === 'content.review.started')).toBe(false);
  });
});
