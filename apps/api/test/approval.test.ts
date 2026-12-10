import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, staffKit } from './staff-kit';
import { FakeClock, correctResponse, items as publicItems, startApp } from './helpers';

/**
 * L1.4: approval rests on a completed review and on the findings it shared. Every case goes through the HTTP API, as
 * a client that ignores the Studio UI would.
 */
const unitDir = join(__dirname, '../../../content/mathematics/quadratic-equations');
const readJson = (f: string) => JSON.parse(readFileSync(join(unitDir, f), 'utf8'));
const golden = (label = '1.0.0') => ({
  unit: { ...readJson('unit.json'), packVersion: label },
  items: readJson('items.json'),
  lessons: readJson('lessons.json'),
  workedExamples: readJson('worked-examples.json'),
  misconceptions: readJson('misconceptions.json'),
});
const mainIds = publicItems.filter((i) => i.bank === 'main').map((i) => i.id);
const clean = () => Object.fromEntries(mainIds.map((id) => [id, correctResponse(id)]));
const base = '/v1/studio/subjects/mathematics';
const SECRET = 'PRIVATE-NOTE-do-not-leak';
const SHARED = 'Shared finding text for the author';

let ctx: Awaited<ReturnType<typeof startApp>>;
let kit: ReturnType<typeof staffKit>;
beforeEach(async () => {
  const clock = new FakeClock();
  ctx = await startApp(
    {
      BOOTSTRAP_ADMIN_EMAIL: ADMIN.email,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password,
      CONTENT_SEED_DIR: '',
    },
    clock,
  );
  kit = staffKit(() => ctx, clock);
});
afterEach(async () => {
  await ctx.app.close();
});

async function team() {
  const admin = await kit.signIn(ADMIN.email, ADMIN.password);
  const m = (email: string, role: string) => kit.staffWith(admin, email, role, 'mathematics');
  return {
    admin,
    author: await m('author@chordially.test', 'author'),
    reviewer: await m('reviewer@chordially.test', 'reviewer'),
    reviewer2: await m('reviewer2@chordially.test', 'sme'),
    editor: await m('editor@chordially.test', 'editor'),
    editor2: await m('editor2@chordially.test', 'editor'),
  };
}
type Team = Awaited<ReturnType<typeof team>>;
const post = (token: string, path: string, body?: object) =>
  kit.post(`${base}${path}`, token, body);
const inReview = async (token: string, label = '1.0.0') => {
  const id = (await post(token, '/versions', { source: golden(label), reason: 'approval test' }))
    .body.id as string;
  expect((await post(token, `/versions/${id}/submit`, { reason: 'ready now' })).status).toBe(200);
  return id;
};
const finding = (over: object = {}) => ({
  locationKind: 'item',
  locationId: 'Q1.1',
  category: 'accuracy',
  severity: 'blocking',
  text: SHARED,
  visibility: 'author',
  ...over,
});
/** Starts the review, solves cleanly, records the findings given, and returns their ids. Does not submit. */
async function reviewWith(token: string, id: string, findings: object[] = []) {
  expect((await post(token, `/versions/${id}/review`)).status).toBe(200);
  expect((await post(token, `/versions/${id}/blind-solves`, { answers: clean() })).status).toBe(
    201,
  );
  const ids: string[] = [];
  for (const f of findings) {
    const res = await post(token, `/versions/${id}/review/findings`, finding(f));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    ids.push(res.body.id as string);
  }
  return ids;
}
const submit = (token: string, id: string) => post(token, `/versions/${id}/review/submit`);
const approve = (token: string, id: string, body: object = { reason: 'approved after review' }) =>
  post(token, `/versions/${id}/approve`, body);
const reasons = (res: { body: { title: string } }) => res.body.title.split(',').sort();
const approval = (token: string, id: string) => kit.get(`${base}/versions/${id}/approval`, token);
const auditOf = async (t: Team, id: string) =>
  (await kit.get(`/v1/console/audit?targetId=${id}&limit=200`, t.admin)).body.events as {
    action: string;
    actorId: string;
    reason: string | null;
    metadata: Record<string, unknown>;
  }[];
const stateOf = async (t: Team, id: string) =>
  (await kit.get(`${base}/versions/${id}`, t.editor.token)).body.version.state as string;

describe('a completed review is required', () => {
  it('a clean solve and an open review are not enough; submitting the review is', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    expect(reasons(await approve(t.editor.token, id))).toEqual([
      'blind_solve_required',
      'review_required',
    ]);
    await reviewWith(t.reviewer.token, id);
    const before = await approve(t.editor.token, id);
    expect(before.status).toBe(409);
    expect(reasons(before)).toEqual(['review_required']);
    expect(await stateOf(t, id)).toBe('in_review');
    expect((await submit(t.reviewer.token, id)).body).toMatchObject({ outcome: 'clean' });
    const ok = await approve(t.editor.token, id);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ id, state: 'approved' });
  });

  it('the reviewer who submitted the clean review may approve: only the author is excluded', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await reviewWith(t.reviewer.token, id);
    await submit(t.reviewer.token, id);
    expect((await approve(t.reviewer.token, id)).status).toBe(200);
  });

  it('a version only ever returned is not approvable, even after a later clean solve', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await post(t.reviewer.token, `/versions/${id}/review`);
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, {
      answers: { ...clean(), [mainIds[0] as string]: 'zzz' },
    });
    expect((await submit(t.reviewer.token, id)).body.outcome).toBe('changes_requested');
    // Solving again after submission does not change the submitted verdict.
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: clean() });
    expect(reasons(await approve(t.editor.token, id))).toEqual(['review_changes_requested']);
  });

  it('the blind solve stays mandatory: a review cannot be submitted without one', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await post(t.reviewer.token, `/versions/${id}/review`);
    expect((await submit(t.reviewer.token, id)).body.title).toBe('blind_solve_required');
    expect(reasons(await approve(t.editor.token, id))).toEqual([
      'blind_solve_required',
      'review_required',
    ]);
  });
});

describe('two-person rule', () => {
  it('an author who also holds review rights can neither review nor approve their own version', async () => {
    const t = await team();
    const id = await inReview(t.editor.token);
    expect((await post(t.editor.token, `/versions/${id}/review`)).status).toBe(403);
    expect(
      (await post(t.editor.token, `/versions/${id}/blind-solves`, { answers: clean() })).status,
    ).toBe(403);
    await reviewWith(t.reviewer.token, id);
    await submit(t.reviewer.token, id);
    const own = await approve(t.editor.token, id);
    expect(own.status).toBe(403);
    expect(own.body.title).toBe('two_person_rule');
    expect((await approval(t.editor.token, id)).body).toMatchObject({
      eligible: false,
      reasons: ['two_person_rule'],
    });
    expect((await approve(t.editor2.token, id)).status).toBe(200);
  });

  it('forged reviewer, approver or status fields are refused, not trusted', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    for (const body of [
      { reason: 'forged approver', approverId: t.reviewer.id },
      { reason: 'forged reviewer', reviewerId: t.reviewer.id },
      { reason: 'forged author', authorId: t.editor.id },
      { reason: 'client says ok', eligible: true },
      { reason: 'client says clean', outcome: 'clean' },
    ]) {
      const res = await approve(t.editor.token, id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    await post(t.reviewer.token, `/versions/${id}/review`);
    const [fid] = await reviewWith(t.reviewer.token, id, [{}]);
    for (const body of [
      { resolved: true, reviewerId: t.reviewer2.id },
      { resolved: true, blocksApproval: false },
      { status: 'submitted' },
    ])
      expect(
        (await post(t.reviewer.token, `/versions/${id}/review/findings/${fid}`, body)).status,
      ).toBe(400);
    expect(await stateOf(t, id)).toBe('in_review');
  });
});

describe('blocking findings', () => {
  it('an unresolved shared blocking finding refuses approval, and the refusal is audited without its text', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await reviewWith(t.reviewer.token, id, [{}]);
    expect((await submit(t.reviewer.token, id)).body.outcome).toBe('changes_requested');
    const res = await approve(t.editor.token, id);
    expect(res.status).toBe(409);
    expect(reasons(res)).toEqual(['blocking_findings_open', 'review_changes_requested']);
    expect(JSON.stringify(res.body)).not.toContain(SHARED);
    expect(await stateOf(t, id)).toBe('in_review');
    const log = await auditOf(t, id);
    const refused = log.find(
      (e) => e.action === 'content.version.refused' && e.metadata['attempted'] === 'approve',
    );
    expect(refused?.metadata).toMatchObject({
      violations: ['review_changes_requested', 'blocking_findings_open'],
      openBlockingFindings: 1,
    });
    expect(log.some((e) => e.action === 'content.version.approve')).toBe(false);
    expect(JSON.stringify(log)).not.toContain(SHARED);
  });

  it('major counts as blocking; minor findings and suggestions do not', async () => {
    const t = await team();
    const major = await inReview(t.author.token, '1.0.1');
    await reviewWith(t.reviewer.token, major, [{ severity: 'major' }]);
    await submit(t.reviewer.token, major);
    expect(reasons(await approve(t.editor.token, major))).toContain('blocking_findings_open');

    const minor = await inReview(t.author.token, '1.0.2');
    await reviewWith(t.reviewer.token, minor, [
      { severity: 'minor' },
      { severity: 'suggestion', category: 'clarity' },
    ]);
    expect((await submit(t.reviewer.token, minor)).body.outcome).toBe('clean');
    expect((await approve(t.editor.token, minor)).status).toBe(200);
  });

  it('a finding the reviewer resolved before submitting does not block', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    const [fid] = await reviewWith(t.reviewer.token, id, [{}]);
    const res = await post(t.reviewer.token, `/versions/${id}/review/findings/${fid}`, {
      resolved: true,
    });
    expect(res.body).toMatchObject({ resolved: true, blocksApproval: false });
    expect((await submit(t.reviewer.token, id)).body.outcome).toBe('clean');
    expect((await approve(t.editor.token, id)).status).toBe(200);
    const updated = (await auditOf(t, id)).find(
      (e) => e.action === 'content.review.finding_updated',
    );
    expect(updated?.metadata['change']).toEqual({
      resolution: 'resolved',
      blocksApprovalBefore: true,
      blocksApprovalAfter: false,
    });
  });

  it('a reopened finding blocks again, and both changes are audited', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    const [fid] = await reviewWith(t.reviewer.token, id, [{}]);
    const path = `/versions/${id}/review/findings/${fid}`;
    await post(t.reviewer.token, path, { resolved: true });
    expect((await post(t.reviewer.token, path, { resolved: false })).body.blocksApproval).toBe(
      true,
    );
    expect((await submit(t.reviewer.token, id)).body.outcome).toBe('changes_requested');
    expect(reasons(await approve(t.editor.token, id))).toContain('blocking_findings_open');
    const changes = (await auditOf(t, id))
      .filter((e) => e.action === 'content.review.finding_updated')
      .map((e) => (e.metadata['change'] as { resolution: string }).resolution)
      .reverse();
    expect(changes).toEqual(['resolved', 'reopened']);
  });

  it('there is no dismissal: a submitted finding cannot be resolved, downgraded or hidden afterwards', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    const [fid] = await reviewWith(t.reviewer.token, id, [{}]);
    await submit(t.reviewer.token, id);
    const path = `/versions/${id}/review/findings/${fid}`;
    for (const change of [{ resolved: true }, { severity: 'minor' }, { visibility: 'internal' }])
      expect((await post(t.reviewer.token, path, change)).body.title).toBe(
        'review_already_submitted',
      );
    expect(reasons(await approve(t.editor.token, id))).toContain('blocking_findings_open');
  });

  it('a reviewer’s own downgrade before submitting is audited as no longer blocking', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    const [fid] = await reviewWith(t.reviewer.token, id, [{}]);
    await post(t.reviewer.token, `/versions/${id}/review/findings/${fid}`, { severity: 'minor' });
    await submit(t.reviewer.token, id);
    expect((await approve(t.editor.token, id)).status).toBe(200);
    const updated = (await auditOf(t, id)).find(
      (e) => e.action === 'content.review.finding_updated',
    );
    expect(updated?.metadata).toMatchObject({
      changed: ['severity'],
      change: { blocksApprovalBefore: true, blocksApprovalAfter: false },
    });
  });

  it('only the finding’s own reviewer can resolve it: not the author, another reviewer or an approver', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    const [fid] = await reviewWith(t.reviewer.token, id, [{}]);
    const path = `/versions/${id}/review/findings/${fid}`;
    expect((await post(t.author.token, path, { resolved: true })).status).toBe(403);
    await post(t.reviewer2.token, `/versions/${id}/review`);
    expect((await post(t.reviewer2.token, path, { resolved: true })).status).toBe(404);
    await post(t.editor.token, `/versions/${id}/review`);
    expect((await post(t.editor.token, path, { resolved: true })).status).toBe(404);
    expect(
      (await kit.get(`${base}/versions/${id}/review`, t.reviewer.token)).body.findings[0],
    ).toMatchObject({ resolved: false, blocksApproval: true });
  });

  it('a blocking finding from one submitted review blocks even when another review is clean', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await reviewWith(t.reviewer.token, id);
    await submit(t.reviewer.token, id);
    await reviewWith(t.reviewer2.token, id, [{}]);
    await submit(t.reviewer2.token, id);
    expect(reasons(await approve(t.editor.token, id))).toEqual(['blocking_findings_open']);
    expect((await approval(t.editor.token, id)).body).toMatchObject({
      eligible: false,
      submittedReviews: 2,
      cleanReviews: 1,
      openBlockingFindings: 1,
    });
  });

  it('a review still in progress neither counts nor blocks, and cannot be submitted after approval', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await reviewWith(t.reviewer.token, id);
    await submit(t.reviewer.token, id);
    await reviewWith(t.reviewer2.token, id, [{}]);
    expect((await approval(t.editor.token, id)).body).toMatchObject({
      eligible: true,
      reviewsInProgress: 1,
    });
    expect((await approve(t.editor.token, id)).status).toBe(200);
    const late = await submit(t.reviewer2.token, id);
    expect(late.status).toBe(409);
    expect(late.body.title).toMatch(/invalid_transition/);
    expect(
      (await post(t.reviewer2.token, `/versions/${id}/review/findings`, finding())).status,
    ).toBe(409);
  });

  it('findings on another version of the same unit never affect this one', async () => {
    const t = await team();
    const blocked = await inReview(t.author.token, '1.0.0');
    await reviewWith(t.reviewer.token, blocked, [{}]);
    await submit(t.reviewer.token, blocked);
    const next = await inReview(t.author.token, '1.0.1');
    await reviewWith(t.reviewer.token, next);
    await submit(t.reviewer.token, next);
    expect((await approval(t.editor.token, next)).body).toMatchObject({
      eligible: true,
      openBlockingFindings: 0,
    });
    expect((await approve(t.editor.token, next)).status).toBe(200);
    expect(reasons(await approve(t.editor.token, blocked))).toContain('blocking_findings_open');
  });
});

describe('private notes', () => {
  it('a private note never blocks, and never reaches the author, the approval view or the audit log', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await reviewWith(t.reviewer.token, id, [
      { visibility: 'internal', text: SECRET },
      { severity: 'minor', text: SHARED },
    ]);
    expect((await submit(t.reviewer.token, id)).body.outcome).toBe('clean');
    const fb = await kit.get(`${base}/versions/${id}/feedback`, t.author.token);
    expect(fb.body.reviews[0].findings).toEqual([
      expect.objectContaining({ text: SHARED, severity: 'minor', blocksApproval: false }),
    ]);
    const view = await approval(t.editor.token, id);
    expect(view.body).toEqual({
      versionId: id,
      state: 'in_review',
      eligible: true,
      reasons: [],
      submittedReviews: 1,
      cleanReviews: 1,
      openBlockingFindings: 0,
      reviewsInProgress: 0,
    });
    expect((await approve(t.editor.token, id)).status).toBe(200);
    // The audit log records who acted (staff-only); responses for the author and approver name no reviewer.
    for (const body of [fb.body, view.body])
      expect(JSON.stringify(body)).not.toContain(t.reviewer.id);
    for (const body of [fb.body, view.body, await auditOf(t, id)])
      expect(JSON.stringify(body)).not.toContain(SECRET);
  });

  it('the author sees which shared findings block approval', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await reviewWith(t.reviewer.token, id, [{}, { severity: 'suggestion', category: 'clarity' }]);
    await submit(t.reviewer.token, id);
    const fb = (await kit.get(`${base}/versions/${id}/feedback`, t.author.token)).body;
    expect(
      fb.reviews[0].findings.map((f: { severity: string; blocksApproval: boolean }) => [
        f.severity,
        f.blocksApproval,
      ]),
    ).toEqual([
      ['blocking', true],
      ['suggestion', false],
    ]);
  });
});

describe('the approval view and the lifecycle around it', () => {
  it('needs review rights in the subject', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    expect((await approval(t.author.token, id)).status).toBe(403);
    expect((await ctx.http().get(`${base}/versions/${id}/approval`)).status).toBe(401);
    expect(
      (await kit.get(`/v1/studio/subjects/physics/versions/${id}/approval`, t.editor.token)).status,
    ).toBe(403);
  });

  it('nothing is approvable after rejection, approval or withdrawal', async () => {
    const t = await team();
    const rejected = await inReview(t.author.token, '1.0.0');
    await reviewWith(t.reviewer.token, rejected);
    await submit(t.reviewer.token, rejected);
    await post(t.editor.token, `/versions/${rejected}/reject`, { reason: 'not this one' });
    expect((await approve(t.editor.token, rejected)).body.title).toMatch(/invalid_transition/);
    expect((await approval(t.editor.token, rejected)).body).toMatchObject({
      eligible: false,
      reasons: ['invalid_transition:rejected->approve'],
    });

    const live = await inReview(t.author.token, '1.0.1');
    await reviewWith(t.reviewer.token, live);
    await submit(t.reviewer.token, live);
    expect((await approve(t.editor.token, live)).status).toBe(200);
    expect((await approve(t.editor2.token, live)).body.title).toMatch(/invalid_transition/);
    expect(
      (await post(t.editor.token, `/versions/${live}/publish`, { reason: 'ship it' })).status,
    ).toBe(200);
    expect(
      (await post(t.editor.token, `/versions/${live}/withdraw`, { reason: 'error found' })).status,
    ).toBe(200);
    expect((await approve(t.editor.token, live)).body.title).toMatch(/invalid_transition/);
  });

  it('approval records what it rested on, as counts', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    await reviewWith(t.reviewer.token, id, [{ severity: 'minor' }]);
    await submit(t.reviewer.token, id);
    await approve(t.editor.token, id);
    const published = await post(t.editor.token, `/versions/${id}/publish`, { reason: 'ship it' });
    expect(published.status).toBe(200);
    const log = await auditOf(t, id);
    const counts = { submittedReviews: 1, cleanReviews: 1, openBlockingFindings: 0 };
    expect(log.find((e) => e.action === 'content.version.approve')?.metadata['review']).toEqual(
      counts,
    );
    expect(log.find((e) => e.action === 'content.version.publish')?.metadata).toMatchObject({
      review: counts,
      releaseId: published.body.releaseId,
    });
    expect(log.find((e) => e.action === 'content.review.submitted')?.metadata).toMatchObject({
      outcome: 'clean',
      openBlocking: 0,
    });
  });
});
