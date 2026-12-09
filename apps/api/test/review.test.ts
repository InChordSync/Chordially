import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, staffKit } from './staff-kit';
import {
  FakeClock,
  correctResponse,
  items as publicItems,
  startApp,
  wrongResponse,
} from './helpers';

const unitDir = join(__dirname, '../../../content/mathematics/quadratic-equations');
const readJson = (f: string) => JSON.parse(readFileSync(join(unitDir, f), 'utf8'));
const golden = () => ({
  unit: readJson('unit.json'),
  items: readJson('items.json'),
  lessons: readJson('lessons.json'),
  workedExamples: readJson('worked-examples.json'),
  misconceptions: readJson('misconceptions.json'),
});
const mainIds = publicItems.filter((i) => i.bank === 'main').map((i) => i.id);
const clean = () => Object.fromEntries(mainIds.map((id) => [id, correctResponse(id)]));
const base = '/v1/studio/subjects/mathematics';
const UNIT = 'mathematics.quadratic-equations';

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
  const m = (email: string, role: string, subject = 'mathematics') =>
    kit.staffWith(admin, email, role, subject);
  return {
    admin,
    author: await m('author@chordially.test', 'author'),
    reviewer: await m('reviewer@chordially.test', 'reviewer'),
    reviewer2: await m('reviewer2@chordially.test', 'reviewer'),
    sme: await m('sme@chordially.test', 'sme'),
    editor: await m('editor@chordially.test', 'editor'),
    physics: await m('physics@chordially.test', 'reviewer', 'physics'),
  };
}
type Team = Awaited<ReturnType<typeof team>>;
const inReview = async (t: Team) => {
  const id = (
    await kit.post(`${base}/versions`, t.author.token, { source: golden(), reason: 'review test' })
  ).body.id as string;
  expect(
    (await kit.post(`${base}/versions/${id}/submit`, t.author.token, { reason: 'ready now' }))
      .status,
  ).toBe(200);
  return id;
};
const auditOf = async (t: Team, id: string) =>
  (await kit.get(`/v1/console/audit?targetId=${id}&limit=100`, t.admin)).body.events as {
    action: string;
    actorId: string;
    metadata: Record<string, unknown>;
  }[];
const finding = (over: object = {}) => ({
  locationKind: 'item',
  locationId: 'Q1.1',
  category: 'accuracy',
  severity: 'major',
  text: 'The second option is also arguably quadratic.',
  visibility: 'author',
  ...over,
});
const post = (t: string, path: string, body?: object) => kit.post(`${base}${path}`, t, body);

describe('review queue', () => {
  it('lists versions awaiting review for reviewers of the subject, never their own', async () => {
    const t = await team();
    const id = await inReview(t);
    await kit.post(`${base}/versions`, t.author.token, {
      source: golden(),
      reason: 'a draft only',
    });
    const q = await kit.get(`${base}/review-queue`, t.reviewer.token);
    expect(q.status).toBe(200);
    expect(q.body.reviews).toHaveLength(1);
    expect(q.body.reviews[0]).toMatchObject({
      id,
      unitId: UNIT,
      state: 'in_review',
      review: 'not_started',
      solved: false,
      validation: { ok: true },
    });
    expect((await kit.get(`${base}/review-queue`, t.sme.token)).body.reviews).toHaveLength(1);
    // An editor who wrote it never sees it in their own queue.
    const own = await kit.post(`${base}/versions`, t.editor.token, {
      source: { ...golden(), unit: { ...golden().unit, packVersion: '9.9.9' } },
      reason: 'editor draft',
    });
    await kit.post(`${base}/versions/${own.body.id}/submit`, t.editor.token, {
      reason: 'ready now',
    });
    const eq = (await kit.get(`${base}/review-queue`, t.editor.token)).body.reviews;
    expect(eq.map((r: { id: string }) => r.id)).toEqual([id]);
  });
  it('is closed to authors, other subjects and anonymous callers', async () => {
    const t = await team();
    await inReview(t);
    expect((await kit.get(`${base}/review-queue`, t.author.token)).status).toBe(403);
    expect((await kit.get(`${base}/review-queue`, t.physics.token)).status).toBe(403);
    expect((await ctx.http().get(`${base}/review-queue`)).status).toBe(401);
  });
  it('shows a review as in progress, then returned or complete, and keeps it after approval moves on', async () => {
    const t = await team();
    const id = await inReview(t);
    await post(t.reviewer.token, `/versions/${id}/review`);
    expect((await kit.get(`${base}/review-queue`, t.reviewer.token)).body.reviews[0].review).toBe(
      'in_progress',
    );
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: clean() });
    expect((await post(t.reviewer.token, `/versions/${id}/review/submit`)).body).toMatchObject({
      status: 'complete',
      outcome: 'clean',
    });
    expect((await kit.get(`${base}/review-queue`, t.reviewer.token)).body.reviews[0]).toMatchObject(
      {
        review: 'complete',
        solved: true,
      },
    );
    // The other reviewer has not started it.
    expect((await kit.get(`${base}/review-queue`, t.reviewer2.token)).body.reviews[0].review).toBe(
      'not_started',
    );
  });
});

describe('blind view', () => {
  it('carries the learner-facing unit and questions, and no keys or marking data', async () => {
    const t = await team();
    const id = await inReview(t);
    const res = await kit.get(`${base}/versions/${id}/blind-view`, t.reviewer.token);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.unit.lessons.length).toBeGreaterThan(0);
    expect(res.body.items).toHaveLength(mainIds.length);
    const text = JSON.stringify(res.body);
    for (const leak of [
      'correctChoiceId',
      'accepted',
      'solutionHtml',
      'commonWrong',
      'explanation',
      'keys',
      '"correct"',
    ])
      expect(text, leak).not.toContain(leak);
  });
  it('is refused to the author, whatever role they hold', async () => {
    const t = await team();
    const own = await kit.post(`${base}/versions`, t.editor.token, {
      source: golden(),
      reason: 'editor draft',
    });
    await kit.post(`${base}/versions/${own.body.id}/submit`, t.editor.token, {
      reason: 'ready now',
    });
    const res = await kit.get(`${base}/versions/${own.body.id}/blind-view`, t.editor.token);
    expect(res.status).toBe(403);
    expect(res.body.title).toBe('two_person_rule');
  });
  it('is closed to authors, other subjects and anonymous callers', async () => {
    const t = await team();
    const id = await inReview(t);
    expect((await kit.get(`${base}/versions/${id}/blind-view`, t.author.token)).status).toBe(403);
    expect((await kit.get(`${base}/versions/${id}/blind-view`, t.physics.token)).status).toBe(403);
    expect((await ctx.http().get(`${base}/versions/${id}/blind-view`)).status).toBe(401);
  });
  it('gives a non-author reviewer no alternate route to the source or the keys', async () => {
    const t = await team();
    const id = await inReview(t);
    for (const who of [t.reviewer, t.sme, t.reviewer2]) {
      expect((await kit.get(`${base}/versions/${id}/source`, who.token)).status).toBe(403);
      const detail = await kit.get(`${base}/versions/${id}`, who.token);
      expect(JSON.stringify(detail.body)).not.toContain('"correct"');
      expect(detail.body.version.source).toBeUndefined();
    }
    expect((await kit.get(`${base}/versions/${id}/source`, t.editor.token)).status).toBe(403);
  });
});

describe('independent blind solve', () => {
  it('lets a non-author solve; the server marks it and records it against the exact version', async () => {
    const t = await team();
    const id = await inReview(t);
    const view = (await kit.get(`${base}/versions/${id}/blind-view`, t.reviewer.token)).body;
    const res = await post(t.reviewer.token, `/versions/${id}/blind-solves`, {
      answers: { ...clean(), [mainIds[0] as string]: wrongResponse(mainIds[0] as string) },
      contentHash: view.contentHash,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ clean: false, mismatchedItemIds: [mainIds[0]] });
    const mine = (await kit.get(`${base}/versions/${id}/review`, t.reviewer.token)).body;
    expect(mine.solve).toMatchObject({ contentHash: view.contentHash, clean: false });
    expect(mine.attempts).toBe(1);
  });
  it('refuses the author, even with an editor role', async () => {
    const t = await team();
    const own = (
      await kit.post(`${base}/versions`, t.editor.token, {
        source: golden(),
        reason: 'editor draft',
      })
    ).body.id as string;
    await kit.post(`${base}/versions/${own}/submit`, t.editor.token, { reason: 'ready now' });
    expect(
      (await post(t.editor.token, `/versions/${own}/blind-solves`, { answers: clean() })).status,
    ).toBe(403);
    expect((await post(t.editor.token, `/versions/${own}/review`)).status).toBe(403);
    expect((await kit.get(`${base}/versions/${own}/review`, t.editor.token)).status).toBe(403);
    expect((await post(t.editor.token, `/versions/${own}/review/findings`, finding())).status).toBe(
      403,
    );
    expect((await post(t.editor.token, `/versions/${own}/review/submit`)).status).toBe(403);
  });
  it('ignores and rejects forged client scores and correctness flags', async () => {
    const t = await team();
    const id = await inReview(t);
    for (const forged of [
      { score: 100 },
      { clean: true },
      { matched: 99, total: 99 },
      { mismatchedItemIds: [] },
    ]) {
      const res = await post(t.reviewer.token, `/versions/${id}/blind-solves`, {
        answers: { [mainIds[0] as string]: wrongResponse(mainIds[0] as string) },
        ...forged,
      });
      expect(res.status, JSON.stringify(forged)).toBe(400);
    }
    // Nothing was recorded by the refused requests.
    expect((await kit.get(`${base}/versions/${id}/review`, t.reviewer.token)).body.attempts).toBe(
      0,
    );
    // Answers shaped like marking results are just answers, and are marked as wrong.
    const odd = await post(t.reviewer.token, `/versions/${id}/blind-solves`, {
      answers: { [mainIds[0] as string]: 'correct' },
    });
    expect(odd.body).toMatchObject({ clean: false });
  });
  it('refuses a solve for content other than what was shown, and for unknown items', async () => {
    const t = await team();
    const id = await inReview(t);
    const other = 'a'.repeat(64);
    const res = await post(t.reviewer.token, `/versions/${id}/blind-solves`, {
      answers: clean(),
      contentHash: other,
    });
    expect(res.status).toBe(409);
    expect(res.body.title).toBe('version_changed');
    expect(
      (await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: { nope: 'x' } }))
        .status,
    ).toBe(400);
  });
  it('limits attempts so marking feedback cannot be used to search for the keys', async () => {
    const t = await team();
    const id = await inReview(t);
    const wrong = { [mainIds[0] as string]: wrongResponse(mainIds[0] as string) };
    for (let n = 0; n < 5; n++)
      expect(
        (await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: wrong })).status,
      ).toBe(201);
    const sixth = await post(t.reviewer.token, `/versions/${id}/blind-solves`, {
      answers: clean(),
    });
    expect(sixth.status).toBe(409);
    expect(sixth.body.title).toBe('blind_solve_attempts_exhausted');
    // Another reviewer has their own attempts.
    expect(
      (await post(t.reviewer2.token, `/versions/${id}/blind-solves`, { answers: clean() })).status,
    ).toBe(201);
  });
  it('never accepts more than five simultaneous attempts', async () => {
    const t = await team();
    const id = await inReview(t);
    const wrong = { [mainIds[0] as string]: wrongResponse(mainIds[0] as string) };
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: wrong }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
    expect((await kit.get(`${base}/versions/${id}/review`, t.reviewer.token)).body.attempts).toBe(
      5,
    );
  });
  it('only accepts solves while the version is in review', async () => {
    const t = await team();
    const draft = (
      await kit.post(`${base}/versions`, t.author.token, { source: golden(), reason: 'draft only' })
    ).body.id;
    const res = await post(t.reviewer.token, `/versions/${draft}/blind-solves`, {
      answers: clean(),
    });
    expect(res.status).toBe(409);
    expect(res.body.title).toMatch(/invalid_transition/);
    expect((await post(t.reviewer.token, `/versions/${draft}/review`)).status).toBe(409);
  });
  it('shared version detail shows tallies, never which items a reviewer got wrong', async () => {
    const t = await team();
    const id = await inReview(t);
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, {
      answers: { [mainIds[0] as string]: wrongResponse(mainIds[0] as string) },
    });
    const detail = await kit.get(`${base}/versions/${id}`, t.author.token);
    expect(detail.body.solves[0]).not.toHaveProperty('mismatchedItemIds');
    expect(detail.body.solves[0]).toMatchObject({ solverId: t.reviewer.id });
  });
});

describe('findings, notes and review submission', () => {
  it('opens once, records located findings, and submits with a server-computed outcome', async () => {
    const t = await team();
    const id = await inReview(t);
    const a = await post(t.reviewer.token, `/versions/${id}/review`);
    const b = await post(t.reviewer.token, `/versions/${id}/review`);
    expect(a.status).toBe(200);
    expect(b.body.startedAt).toBe(a.body.startedAt);
    const f = await post(t.reviewer.token, `/versions/${id}/review/findings`, finding());
    expect(f.status).toBe(201);
    expect(f.body).not.toHaveProperty('reviewerId');
    // Submission needs the independent solve first.
    const early = await post(t.reviewer.token, `/versions/${id}/review/submit`);
    expect(early.status).toBe(409);
    expect(early.body.title).toBe('blind_solve_required');
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: clean() });
    // A clean solve with an open major finding is returned.
    const done = await post(t.reviewer.token, `/versions/${id}/review/submit`);
    expect(done.body).toMatchObject({ status: 'returned', outcome: 'changes_requested' });
    // The version itself did not move: approval is not part of review.
    expect((await kit.get(`${base}/versions/${id}`, t.author.token)).body.version.state).toBe(
      'in_review',
    );
    // And a second submission is refused.
    expect((await post(t.reviewer.token, `/versions/${id}/review/submit`)).status).toBe(409);
  });
  it('a resolved finding no longer holds the review back; a failed solve does', async () => {
    const t = await team();
    const id = await inReview(t);
    await post(t.reviewer.token, `/versions/${id}/review`);
    const f = (await post(t.reviewer.token, `/versions/${id}/review/findings`, finding())).body;
    const upd = await post(t.reviewer.token, `/versions/${id}/review/findings/${f.id}`, {
      resolved: true,
    });
    expect(upd.body.resolved).toBe(true);
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, {
      answers: { [mainIds[0] as string]: wrongResponse(mainIds[0] as string) },
    });
    expect((await post(t.reviewer.token, `/versions/${id}/review/submit`)).body.outcome).toBe(
      'changes_requested',
    );
  });
  it('validates findings: known locations only, bounded text, no forged fields', async () => {
    const t = await team();
    const id = await inReview(t);
    await post(t.reviewer.token, `/versions/${id}/review`);
    const at = `/versions/${id}/review/findings`;
    expect((await post(t.reviewer.token, at, finding({ locationId: 'Q99.9' }))).body.title).toBe(
      'unknown_location',
    );
    expect((await post(t.reviewer.token, at, finding({ locationKind: 'nowhere' }))).status).toBe(
      400,
    );
    expect((await post(t.reviewer.token, at, finding({ text: '' }))).status).toBe(400);
    expect((await post(t.reviewer.token, at, finding({ text: 'x'.repeat(2001) }))).status).toBe(
      400,
    );
    expect((await post(t.reviewer.token, at, finding({ reviewerId: 'someone' }))).status).toBe(400);
    expect(
      (await post(t.reviewer.token, at, finding({ locationKind: 'unit', locationId: UNIT })))
        .status,
    ).toBe(201);
    expect(
      (await post(t.reviewer.token, at, finding({ locationKind: 'lesson', locationId: 'QE1' })))
        .status,
    ).toBe(201);
  });
  it('requires an open review and freezes findings once submitted', async () => {
    const t = await team();
    const id = await inReview(t);
    const at = `/versions/${id}/review/findings`;
    expect((await post(t.reviewer.token, at, finding())).body.title).toBe('review_not_started');
    await post(t.reviewer.token, `/versions/${id}/review`);
    const f = (await post(t.reviewer.token, at, finding())).body;
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: clean() });
    await post(t.reviewer.token, `/versions/${id}/review/submit`);
    expect((await post(t.reviewer.token, at, finding())).body.title).toBe(
      'review_already_submitted',
    );
    expect((await post(t.reviewer.token, `${at}/${f.id}`, { text: 'changed' })).body.title).toBe(
      'review_already_submitted',
    );
  });
  it('keeps private notes and findings isolated between reviewers, authors and other staff', async () => {
    const t = await team();
    const id = await inReview(t);
    await post(t.reviewer.token, `/versions/${id}/review`);
    const secret = 'CONFIDENTIAL reviewer thoughts about the author';
    const note = (
      await post(t.reviewer.token, `/versions/${id}/review/findings`, {
        ...finding({
          category: 'other',
          severity: 'suggestion',
          text: secret,
          visibility: 'internal',
        }),
      })
    ).body;
    const shared = (
      await post(
        t.reviewer.token,
        `/versions/${id}/review/findings`,
        finding({ text: 'Shared point' }),
      )
    ).body;
    // Another reviewer sees nothing of it, and cannot edit it by id.
    await post(t.reviewer2.token, `/versions/${id}/review`);
    const other = await kit.get(`${base}/versions/${id}/review`, t.reviewer2.token);
    expect(other.body.findings).toEqual([]);
    expect(
      (await post(t.reviewer2.token, `/versions/${id}/review/findings/${note.id}`, { text: 'x' }))
        .status,
    ).toBe(404);
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: clean() });
    await post(t.reviewer.token, `/versions/${id}/review/submit`);
    // The author sees the outcome and the shared finding only.
    const fb = await kit.get(`${base}/versions/${id}/feedback`, t.author.token);
    expect(fb.status).toBe(200);
    expect(fb.body).toMatchObject({ status: 'returned' });
    expect(fb.body.reviews[0].label).toBe('Reviewer 1');
    expect(fb.body.reviews[0].findings.map((x: { id: string }) => x.id)).toEqual([shared.id]);
    const wire = JSON.stringify(fb.body);
    expect(wire).not.toContain(secret);
    expect(wire).not.toContain(t.reviewer.id);
    expect(wire).not.toContain('mismatchedItemIds');
    // Nobody else reads it: not other authors or editors, and shared detail does not carry it.
    for (const who of [t.editor, t.reviewer2, t.reviewer, t.sme])
      expect((await kit.get(`${base}/versions/${id}/feedback`, who.token)).status).toBe(403);
    expect(
      JSON.stringify((await kit.get(`${base}/versions/${id}`, t.author.token)).body),
    ).not.toContain(secret);
    expect(JSON.stringify((await kit.get(`${base}/versions/${id}`, t.admin)).body)).not.toContain(
      secret,
    );
    // The writer still has it.
    expect(
      JSON.stringify((await kit.get(`${base}/versions/${id}/review`, t.reviewer.token)).body),
    ).toContain(secret);
  });
  it('shows the author nothing of an unsubmitted review', async () => {
    const t = await team();
    const id = await inReview(t);
    await post(t.reviewer.token, `/versions/${id}/review`);
    await post(
      t.reviewer.token,
      `/versions/${id}/review/findings`,
      finding({ text: 'Draft thought' }),
    );
    const fb = await kit.get(`${base}/versions/${id}/feedback`, t.author.token);
    expect(fb.body).toMatchObject({ status: 'not_started', reviews: [] });
    expect(JSON.stringify(fb.body)).not.toContain('Draft thought');
  });
  it('is subject scoped for every review route', async () => {
    const t = await team();
    const id = await inReview(t);
    for (const [m, path, body] of [
      ['get', `/versions/${id}/review`, undefined],
      ['post', `/versions/${id}/review`, undefined],
      ['post', `/versions/${id}/review/findings`, finding()],
      ['post', `/versions/${id}/review/submit`, undefined],
      ['get', `/versions/${id}/feedback`, undefined],
    ] as const) {
      const res =
        m === 'get'
          ? await kit.get(`/v1/studio/subjects/physics${path}`, t.physics.token)
          : await kit.post(`/v1/studio/subjects/physics${path}`, t.physics.token, body);
      // A version under another subject is missing, not forbidden, so it cannot be probed.
      expect([403, 404], path).toContain(res.status);
    }
    expect((await kit.get(`${base}/versions/${id}/review`, t.physics.token)).status).toBe(403);
  });
});

describe('review audit', () => {
  it('records each review action by reference, never with notes, keys, answers or tokens', async () => {
    const t = await team();
    const id = await inReview(t);
    await post(t.reviewer.token, `/versions/${id}/review`);
    await post(t.reviewer.token, `/versions/${id}/review`);
    const f = (
      await post(
        t.reviewer.token,
        `/versions/${id}/review/findings`,
        finding({ text: 'PRIVATE-TEXT-1' }),
      )
    ).body;
    await post(t.reviewer.token, `/versions/${id}/review/findings/${f.id}`, {
      text: 'PRIVATE-TEXT-2',
      resolved: true,
    });
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: clean() });
    await post(t.reviewer.token, `/versions/${id}/review/submit`);
    const log = await auditOf(t, id);
    const actions = log.map((e) => e.action).reverse();
    expect(actions.filter((a) => a.startsWith('content.review'))).toEqual([
      'content.review.started',
      'content.review.finding_added',
      'content.review.finding_updated',
      'content.review.submitted',
    ]);
    expect(actions).toContain('content.blind_solve.recorded');
    const wire = JSON.stringify(log);
    for (const bad of ['PRIVATE-TEXT', 'correctChoiceId', 'accepted', t.reviewer.token, 'answers'])
      expect(wire, bad).not.toContain(bad);
    const updated = log.find((e) => e.action === 'content.review.finding_updated');
    expect(updated?.metadata).toMatchObject({ changed: ['resolved', 'text'], resolved: true });
    expect(updated?.actorId).toBe(t.reviewer.id);
  });
});
