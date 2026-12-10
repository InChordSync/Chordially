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

/**
 * L1.4 on real PostgreSQL: approval, publication, review submission and finding changes of one version are serialised
 * on the version's row lock, so no race can approve or publish on evidence that changed underneath it.
 */
(url ? describe : describe.skip)('approval enforcement on PostgreSQL', () => {
  const run = randomUUID().slice(0, 8);
  const admin = { email: `aadmin-${run}@chordially.test`, password: 'correct-horse-battery' };
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let kit: ReturnType<typeof staffKit>;
  let db: PrismaClient;
  let t: Record<'admin' | 'author' | 'reviewer' | 'reviewer2' | 'editor' | 'editor2', string>;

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
    const mk = async (role: string, n = '') =>
      (await kit.staffWith(a, `${role}${n}-${run}@chordially.test`, role, 'mathematics')).token;
    t = {
      admin: a,
      author: await mk('author'),
      reviewer: await mk('reviewer'),
      reviewer2: await mk('sme'),
      editor: await mk('editor'),
      editor2: await mk('editor', '2'),
    };
  });
  afterAll(async () => {
    await db?.$disconnect();
    await ctx?.app.close();
  });

  const post = (token: string, path: string, body?: object) =>
    kit.post(`${base}${path}`, token, body);
  let n = 0;
  const inReview = async () => {
    const id = (
      await post(t.author, '/versions', {
        source: golden(`4.${n++}.0-${run}`),
        reason: 'pg approval',
      })
    ).body.id as string;
    expect((await post(t.author, `/versions/${id}/submit`, { reason: 'ready now' })).status).toBe(
      200,
    );
    return id;
  };
  const blocking = {
    locationKind: 'item',
    locationId: 'Q1.1',
    category: 'accuracy',
    severity: 'blocking',
    text: 'pg blocking finding',
    visibility: 'author',
  };
  /** Opens the review and solves cleanly; returns the ids of the findings recorded. */
  const reviewWith = async (token: string, id: string, findings: object[] = []) => {
    expect((await post(token, `/versions/${id}/review`)).status).toBe(200);
    expect((await post(token, `/versions/${id}/blind-solves`, { answers: answers() })).status).toBe(
      201,
    );
    const ids: string[] = [];
    for (const f of findings)
      ids.push((await post(token, `/versions/${id}/review/findings`, f)).body.id as string);
    return ids;
  };
  const submit = (token: string, id: string) => post(token, `/versions/${id}/review/submit`);
  const act = (token: string, id: string, action: string) =>
    post(token, `/versions/${id}/${action}`, { reason: `pg ${action}` });
  const audits = (id: string, action: string) =>
    db.auditEvent.count({ where: { targetId: id, action } });
  /** Approved or published while a submitted review of the version still shares an unresolved blocking finding. */
  const invalidlyApproved = async (id: string) => {
    const v = await db.contentVersion.findUniqueOrThrow({ where: { id } });
    if (v.state !== 'approved' && v.state !== 'published') return false;
    const submitted = new Set(
      (await db.contentReview.findMany({ where: { versionId: id, status: 'submitted' } })).map(
        (r) => r.reviewerId,
      ),
    );
    const open = await db.contentFinding.findMany({
      where: {
        versionId: id,
        visibility: 'author',
        resolved: false,
        severity: { in: ['blocking', 'major'] },
      },
    });
    return open.some((f) => submitted.has(f.reviewerId));
  };

  it('concurrent approvals approve once, with one audit entry and no duplicate decision', async () => {
    const id = await inReview();
    await reviewWith(t.reviewer, id);
    expect((await submit(t.reviewer, id)).status).toBe(200);
    const tokens = [t.editor, t.editor2, t.reviewer, t.reviewer2];
    const res = await Promise.all(
      Array.from({ length: 12 }, (_, i) => act(tokens[i % 4] as string, id, 'approve')),
    );
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of res.filter((x) => x.status !== 200)) {
      expect(r.status).toBe(409);
      expect(r.body.title).toMatch(/invalid_transition/);
    }
    const v = await db.contentVersion.findUniqueOrThrow({ where: { id } });
    expect(v.state).toBe('approved');
    expect(await audits(id, 'content.version.approve')).toBe(1);
    expect(await db.contentRelease.count({ where: { versionId: id } })).toBe(0);
  });

  it('concurrent publications create one release, one pointer move and one publish entry', async () => {
    const id = await inReview();
    await reviewWith(t.reviewer, id);
    await submit(t.reviewer, id);
    expect((await act(t.editor, id, 'approve')).status).toBe(200);
    const res = await Promise.all(
      Array.from({ length: 8 }, (_, i) => act(i % 2 ? t.editor : t.editor2, id, 'publish')),
    );
    const ok = res.filter((r) => r.status === 200);
    expect(ok).toHaveLength(1);
    const releases = await db.contentRelease.findMany({ where: { versionId: id } });
    expect(releases.map((r) => r.id)).toEqual([ok[0]?.body.releaseId]);
    expect(await audits(id, 'content.version.publish')).toBe(1);
    const pointer = await db.contentPointer.findFirst({
      where: { subjectId: 'mathematics', environment: 'staging', releaseId: releases[0]?.id },
    });
    expect(pointer).not.toBeNull();
  });

  it('a returned review submitted while an approval runs can never leave the version invalidly approved', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const id = await inReview();
      await reviewWith(t.reviewer, id);
      await submit(t.reviewer, id);
      await reviewWith(t.reviewer2, id, [blocking]);
      ids.push(id);
    }
    const outcomes = await Promise.all(
      ids.map(async (id) => {
        const [approved, submitted] = await Promise.all([
          act(t.editor, id, 'approve'),
          submit(t.reviewer2, id),
        ]);
        return {
          id,
          approve: approved.status,
          submit: submitted.status,
          title: approved.body.title,
        };
      }),
    );
    for (const o of outcomes) {
      // Exactly one of them wins: approval first leaves the late review unsubmittable; the review first blocks approval.
      expect([o.approve, o.submit].sort(), JSON.stringify(o)).toEqual([200, 409]);
      if (o.approve === 409) expect(o.title).toContain('blocking_findings_open');
      expect(await invalidlyApproved(o.id)).toBe(false);
      const review2 = await db.contentReview.findMany({
        where: { versionId: o.id, status: 'submitted' },
      });
      expect(review2).toHaveLength(o.submit === 200 ? 2 : 1);
      expect(await audits(o.id, 'content.version.approve')).toBe(o.approve === 200 ? 1 : 0);
      expect(await audits(o.id, 'content.review.submitted')).toBe(review2.length);
    }
  });

  it('resolving or reopening a finding while the review is submitted records an outcome that matches the findings', async () => {
    const cases: { id: string; finding: string; to: boolean }[] = [];
    for (let i = 0; i < 6; i++) {
      const id = await inReview();
      const [finding] = await reviewWith(t.reviewer, id, [blocking]);
      const to = i % 2 === 0;
      // Half start resolved and are reopened during the submission; half start open and are resolved during it.
      if (!to)
        await post(t.reviewer, `/versions/${id}/review/findings/${finding}`, { resolved: true });
      cases.push({ id, finding: finding as string, to });
    }
    await Promise.all(
      cases.map(async (c) => {
        const [changed, submitted] = await Promise.all([
          post(t.reviewer, `/versions/${c.id}/review/findings/${c.finding}`, { resolved: c.to }),
          submit(t.reviewer, c.id),
        ]);
        expect([200, 409]).toContain(changed.status);
        expect([200, 409]).toContain(submitted.status);
        // A submission that raced the change is refused and can simply be retried.
        if (submitted.status === 409) {
          expect(['review_changed', 'review_already_submitted']).toContain(submitted.body.title);
          if (submitted.body.title === 'review_changed')
            expect((await submit(t.reviewer, c.id)).status).toBe(200);
        }
      }),
    );
    for (const c of cases) {
      const review = await db.contentReview.findFirstOrThrow({ where: { versionId: c.id } });
      const finding = await db.contentFinding.findUniqueOrThrow({ where: { id: c.finding } });
      expect(review.status).toBe('submitted');
      // The stored outcome is computed from the findings exactly as they were committed.
      expect(review.outcome).toBe(finding.resolved ? 'clean' : 'changes_requested');
      const decided = await act(t.editor, c.id, 'approve');
      expect(decided.status).toBe(finding.resolved ? 200 : 409);
      expect(await invalidlyApproved(c.id)).toBe(false);
    }
  });

  it('a finding added while the review is submitted is either part of the submission or refused', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const id = await inReview();
      await reviewWith(t.reviewer, id);
      ids.push(id);
    }
    await Promise.all(
      ids.map((id) =>
        Promise.all([
          post(t.reviewer, `/versions/${id}/review/findings`, blocking),
          submit(t.reviewer, id),
        ]),
      ),
    );
    for (const id of ids) {
      let review = await db.contentReview.findFirstOrThrow({ where: { versionId: id } });
      if (review.status !== 'submitted') {
        expect((await submit(t.reviewer, id)).status).toBe(200);
        review = await db.contentReview.findFirstOrThrow({ where: { versionId: id } });
      }
      const findings = await db.contentFinding.count({ where: { versionId: id } });
      const entry = await db.auditEvent.findFirstOrThrow({
        where: { targetId: id, action: 'content.review.submitted' },
      });
      // The submission's record counts every finding that exists: none slipped in after it.
      expect((entry.metadata as { findings: number }).findings).toBe(findings);
      expect(review.outcome).toBe(findings > 0 ? 'changes_requested' : 'clean');
      expect(await audits(id, 'content.review.finding_added')).toBe(findings);
    }
  });

  it('a refused approval or publication commits nothing but its refusal entry', async () => {
    const id = await inReview();
    await reviewWith(t.reviewer, id, [blocking]);
    await submit(t.reviewer, id);
    const before = await db.contentVersion.findUniqueOrThrow({ where: { id } });
    const res = await act(t.editor, id, 'approve');
    expect(res.status).toBe(409);
    const after = await db.contentVersion.findUniqueOrThrow({ where: { id } });
    expect(after).toEqual(before);
    expect(await audits(id, 'content.version.approve')).toBe(0);
    const refused = await db.auditEvent.findMany({
      where: { targetId: id, action: 'content.version.refused' },
    });
    expect(refused).toHaveLength(1);
    expect(refused[0]?.metadata).toMatchObject({
      attempted: 'approve',
      openBlockingFindings: 1,
    });
    expect(JSON.stringify(refused)).not.toContain('pg blocking finding');

    // A version approved before this gate existed (written directly) cannot be published past its findings.
    await db.contentVersion.update({
      where: { id },
      data: { state: 'approved', decidedBy: 'legacy-approver', decidedAt: new Date() },
    });
    const releases = await db.contentRelease.count({ where: { subjectId: 'mathematics' } });
    const published = await act(t.editor, id, 'publish');
    expect(published.status).toBe(409);
    expect(published.body.title).toContain('blocking_findings_open');
    expect(await db.contentRelease.count({ where: { subjectId: 'mathematics' } })).toBe(releases);
    expect((await db.contentVersion.findUniqueOrThrow({ where: { id } })).state).toBe('approved');
    expect(await audits(id, 'content.version.publish')).toBe(0);
  });
});
