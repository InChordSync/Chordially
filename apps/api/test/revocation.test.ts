import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONTENT_STORE } from '../src/common/tokens';
import type { ContentStore } from '../src/lifecycle/content.store';
import { ADMIN, staffKit } from './staff-kit';
import { FakeClock, correctResponse, items as publicItems, startApp } from './helpers';

/**
 * Approval revocation (L1.4 follow-up): approved -> rejected for an approval that was never published, e.g. one
 * granted before reviews were required, which publication now refuses. Exercised through the HTTP API.
 */
const unitDir = join(__dirname, '../../../content/mathematics/quadratic-equations');
const readJson = (f: string) => JSON.parse(readFileSync(join(unitDir, f), 'utf8'));
const golden = (label: string) => ({
  unit: { ...readJson('unit.json'), packVersion: label },
  items: readJson('items.json'),
  lessons: readJson('lessons.json'),
  workedExamples: readJson('worked-examples.json'),
  misconceptions: readJson('misconceptions.json'),
});
const mainIds = publicItems.filter((i) => i.bank === 'main').map((i) => i.id);
const clean = () => Object.fromEntries(mainIds.map((id) => [id, correctResponse(id)]));
const base = '/v1/studio/subjects/mathematics';
const SECRET = 'PRIVATE-NOTE-revocation';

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
const store = () => ctx.app.get<ContentStore>(CONTENT_STORE);

async function team() {
  const admin = await kit.signIn(ADMIN.email, ADMIN.password);
  const m = (email: string, role: string, subject = 'mathematics') =>
    kit.staffWith(admin, email, role, subject);
  return {
    admin,
    author: await m('author@chordially.test', 'author'),
    reviewer: await m('reviewer@chordially.test', 'reviewer'),
    editor: await m('editor@chordially.test', 'editor'),
    editor2: await m('editor2@chordially.test', 'editor'),
    physics: await m('physics@chordially.test', 'editor', 'physics'),
  };
}
type Team = Awaited<ReturnType<typeof team>>;
const post = (token: string, path: string, body?: object) =>
  kit.post(`${base}${path}`, token, body);
const revoke = (token: string, id: string, body: object = { reason: 'approval must not stand' }) =>
  post(token, `/versions/${id}/revoke-approval`, body);
let n = 0;
const inReview = async (token: string) => {
  const id = (
    await post(token, '/versions', { source: golden(`7.${n++}.0`), reason: 'revocation test' })
  ).body.id as string;
  expect((await post(token, `/versions/${id}/submit`, { reason: 'ready now' })).status).toBe(200);
  return id;
};
/** Approved through the full L1.4 lifecycle: clean solve, clean submitted review, non-author approval. */
const approved = async (t: Team, authorToken = t.author.token) => {
  const id = await inReview(authorToken);
  await post(t.reviewer.token, `/versions/${id}/review`);
  await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: clean() });
  await post(t.reviewer.token, `/versions/${id}/review/findings`, {
    locationKind: 'item',
    locationId: 'Q1.1',
    category: 'clarity',
    severity: 'minor',
    text: SECRET,
    visibility: 'internal',
  });
  expect((await post(t.reviewer.token, `/versions/${id}/review/submit`)).body.outcome).toBe(
    'clean',
  );
  expect(
    (await post(t.editor.token, `/versions/${id}/approve`, { reason: 'reviewed' })).status,
  ).toBe(200);
  return id;
};
/** An approval as it was before reviews were required: approved, with no review at all. */
const legacyApproved = async (t: Team) => {
  const id = await inReview(t.author.token);
  expect(
    await store().transition(
      id,
      'in_review',
      'approved',
      {
        decidedBy: t.editor2.id,
        decidedAt: new Date('2026-12-01T10:00:00Z'),
        decisionReason: 'legacy approval',
      },
      { audits: [] },
    ),
  ).toBe(true);
  return id;
};
const version = async (t: Team, id: string) =>
  (await kit.get(`${base}/versions/${id}`, t.editor.token)).body.version as Record<string, unknown>;
const auditOf = async (t: Team, id: string) =>
  (await kit.get(`/v1/console/audit?targetId=${id}&limit=200`, t.admin)).body.events as {
    action: string;
    actorId: string;
    reason: string | null;
    metadata: Record<string, unknown>;
  }[];

describe('a legacy approval that publication refuses', () => {
  it('is stranded until revoked, and revocation retires it without publishing it', async () => {
    const t = await team();
    const id = await legacyApproved(t);
    const refused = await post(t.editor.token, `/versions/${id}/publish`, { reason: 'ship it' });
    expect(refused.status).toBe(409);
    expect(refused.body.title).toContain('review_required');
    // Before this change nothing could move it: reject only starts from in_review.
    expect(
      (await post(t.editor.token, `/versions/${id}/reject`, { reason: 'too late' })).body.title,
    ).toMatch(/invalid_transition:approved->reject/);

    const res = await revoke(t.editor.token, id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id, state: 'rejected' });
    const again = await post(t.editor.token, `/versions/${id}/publish`, { reason: 'ship it' });
    expect(again.body.title).toMatch(/invalid_transition:rejected->publish/);
    expect(
      (await post(t.editor.token, `/versions/${id}/approve`, { reason: 'retry' })).body.title,
    ).toMatch(/invalid_transition/);
    const releases = (await kit.get(`${base}/releases`, t.editor.token)).body;
    expect(releases.releases).toEqual([]);
    expect(releases.pointers).toEqual([]);
  });
});

describe('authorization', () => {
  it('an authorized non-author may revoke an approval granted through the full lifecycle', async () => {
    const t = await team();
    const id = await approved(t);
    expect((await revoke(t.reviewer.token, id)).body).toEqual({ id, state: 'rejected' });
  });

  it('the author cannot revoke the approval of their own version, even holding review rights', async () => {
    const t = await team();
    const id = await approved(t, t.editor2.token);
    const res = await revoke(t.editor2.token, id);
    expect(res.status).toBe(403);
    expect(res.body.title).toBe('two_person_rule');
    expect((await version(t, id))['state']).toBe('approved');
    const log = await auditOf(t, id);
    expect(log.find((e) => e.action === 'content.version.refused')?.metadata).toMatchObject({
      attempted: 'revoke_approval',
      violations: ['two_person_rule'],
    });
    expect(log.some((e) => e.action === 'content.version.revoke_approval')).toBe(false);
  });

  it('staff without review rights in the subject, and anonymous callers, are refused', async () => {
    const t = await team();
    const id = await approved(t);
    expect((await revoke(t.author.token, id)).status).toBe(403);
    // Review rights in another subject do not reach this one, by either subject's route.
    expect((await revoke(t.physics.token, id)).status).toBe(403);
    expect(
      (
        await kit.post(
          `/v1/studio/subjects/physics/versions/${id}/revoke-approval`,
          t.physics.token,
          { reason: 'not my subject' },
        )
      ).status,
    ).toBe(404);
    expect(
      (await ctx.http().post(`${base}/versions/${id}/revoke-approval`).send({ reason: 'anon!' }))
        .status,
    ).toBe(401);
    expect((await version(t, id))['state']).toBe('approved');
  });

  it('client-supplied identities are refused rather than trusted', async () => {
    const t = await team();
    const id = await approved(t, t.editor2.token);
    // The author tries to pass as someone else; an authorized caller tries to name another actor.
    for (const [token, forged] of [
      [t.editor2.token, { reason: 'forged actor', actorId: t.editor.id }],
      [t.editor2.token, { reason: 'forged author', authorId: t.reviewer.id }],
      [t.editor.token, { reason: 'forged approver', approverId: t.reviewer.id }],
      [t.editor.token, { reason: 'forged state', state: 'rejected' }],
    ] as const)
      expect((await revoke(token, id, forged)).status, JSON.stringify(forged)).toBe(400);
    expect((await version(t, id))['state']).toBe('approved');
    // Without forged fields the identity is the session's: the author is still refused.
    expect((await revoke(t.editor2.token, id)).status).toBe(403);
  });
});

describe('state transitions', () => {
  it('needs a meaningful reason', async () => {
    const t = await team();
    const id = await approved(t);
    for (const body of [{}, { reason: '' }, { reason: '     ' }, { reason: '  ab  ' }])
      expect((await revoke(t.editor.token, id, body)).status, JSON.stringify(body)).toBe(400);
    expect((await version(t, id))['state']).toBe('approved');
  });

  it('only revokes approved versions: drafts, versions in review, rejected, published and withdrawn ones are refused', async () => {
    const t = await team();
    const draft = (
      await post(t.author.token, '/versions', { source: golden('7.90.0'), reason: 'draft only' })
    ).body.id as string;
    const review = await inReview(t.author.token);
    const rejected = await inReview(t.author.token);
    await post(t.editor.token, `/versions/${rejected}/reject`, { reason: 'not this one' });
    const published = await approved(t);
    const ship = await post(t.editor.token, `/versions/${published}/publish`, {
      reason: 'ship it',
    });
    expect(ship.status).toBe(200);
    const withdrawn = await approved(t);
    await post(t.editor.token, `/versions/${withdrawn}/publish`, { reason: 'ship it' });
    await post(t.editor.token, `/versions/${withdrawn}/withdraw`, { reason: 'error found' });

    const before = (await kit.get(`${base}/releases`, t.editor.token)).body;
    for (const [id, state] of [
      [draft, 'draft'],
      [review, 'in_review'],
      [rejected, 'rejected'],
      [published, 'published'],
      [withdrawn, 'withdrawn'],
    ] as const) {
      const res = await revoke(t.editor.token, id);
      expect(res.status, state).toBe(409);
      expect(res.body.title).toBe(`invalid_transition:${state}->revoke_approval`);
      expect((await version(t, id))['state']).toBe(state);
    }
    // Published content, its release and the pointers are untouched.
    expect((await kit.get(`${base}/releases`, t.editor.token)).body).toEqual(before);
  });

  it('ordinary rejection is unchanged: it starts from in_review only and records a decision', async () => {
    const t = await team();
    const id = await inReview(t.author.token);
    expect(
      (await post(t.editor.token, `/versions/${id}/reject`, { reason: 'objective unclear' })).body,
    ).toEqual({
      id,
      state: 'rejected',
    });
    expect(await version(t, id)).toMatchObject({
      decidedBy: t.editor.id,
      decisionReason: 'objective unclear',
    });
    const log = await auditOf(t, id);
    expect(log.some((e) => e.action === 'content.version.reject')).toBe(true);
    expect(log.some((e) => e.action === 'content.version.revoke_approval')).toBe(false);
    const ok = await approved(t);
    expect(
      (await post(t.editor.token, `/versions/${ok}/reject`, { reason: 'late reject' })).body.title,
    ).toBe('invalid_transition:approved->reject');
  });
});

describe('audit and history', () => {
  it('records a revocation, distinct from a rejection, and keeps the original approval on the version', async () => {
    const t = await team();
    const id = await legacyApproved(t);
    const before = await version(t, id);
    await revoke(t.reviewer.token, id, { reason: '  approved before reviews were required  ' });
    const after = await version(t, id);
    expect(after['state']).toBe('rejected');
    // The original decision is history: revocation does not overwrite it, and content is unchanged.
    for (const k of [
      'decidedBy',
      'decidedAt',
      'decisionReason',
      'contentHash',
      'authorId',
      'label',
    ])
      expect(after[k], k).toEqual(before[k]);
    expect(after['decidedBy']).toBe(t.editor2.id);

    const log = await auditOf(t, id);
    const entries = log.filter((e) => e.action === 'content.version.revoke_approval');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorId: t.reviewer.id,
      reason: 'approved before reviews were required',
      metadata: {
        subjectId: 'mathematics',
        unitId: 'mathematics.quadratic-equations',
        from: 'approved',
        to: 'rejected',
        contentHash: before['contentHash'],
        revokedApproval: { approvedBy: t.editor2.id, approvedAt: '2026-12-01T10:00:00.000Z' },
        review: { submittedReviews: 0, cleanReviews: 0, openBlockingFindings: 0 },
      },
    });
    expect(log.some((e) => e.action === 'content.version.reject')).toBe(false);
    expect(log.some((e) => e.action === 'content.pointer.moved')).toBe(false);
  });

  it('never writes private reviewer notes into the revocation record', async () => {
    const t = await team();
    const id = await approved(t);
    await revoke(t.editor.token, id);
    const entry = (await auditOf(t, id)).find(
      (e) => e.action === 'content.version.revoke_approval',
    );
    expect(entry?.metadata['review']).toEqual({
      submittedReviews: 1,
      cleanReviews: 1,
      openBlockingFindings: 0,
    });
    expect(JSON.stringify(await auditOf(t, id))).not.toContain(SECRET);
  });

  it('a repeated revocation is refused and recorded once', async () => {
    const t = await team();
    const id = await approved(t);
    const results = await Promise.all([revoke(t.editor.token, id), revoke(t.editor2.token, id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await revoke(t.editor.token, id)).body.title).toBe(
      'invalid_transition:rejected->revoke_approval',
    );
    expect(
      (await auditOf(t, id)).filter((e) => e.action === 'content.version.revoke_approval'),
    ).toHaveLength(1);
  });
});

describe('recovery through a new draft', () => {
  it('the author drafts from the revoked version, and the draft takes the whole lifecycle again', async () => {
    const t = await team();
    const revoked = await legacyApproved(t);
    await revoke(t.editor.token, revoked);
    const src = (await kit.get(`${base}/versions/${revoked}/source`, t.author.token)).body.source;
    expect(src.unit.id).toBe('mathematics.quadratic-equations');
    const created = await post(t.author.token, '/versions', {
      source: { ...src, unit: { ...src.unit, packVersion: '7.99.0' } },
      reason: 'redo after revocation',
      basedOn: revoked,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(created.body).toMatchObject({
      state: 'draft',
      unitId: 'mathematics.quadratic-equations',
      decidedBy: null,
    });
    expect(id).not.toBe(revoked);

    // Nothing carries over: the draft is submitted, solved, reviewed and approved like any other version.
    expect(
      (await post(t.editor.token, `/versions/${id}/approve`, { reason: 'too soon' })).body.title,
    ).toMatch(/invalid_transition:draft->approve/);
    await post(t.author.token, `/versions/${id}/submit`, { reason: 'ready again' });
    const early = await post(t.editor.token, `/versions/${id}/approve`, { reason: 'too soon' });
    expect(early.body.title.split(',').sort()).toEqual(['blind_solve_required', 'review_required']);
    await post(t.reviewer.token, `/versions/${id}/review`);
    await post(t.reviewer.token, `/versions/${id}/blind-solves`, { answers: clean() });
    await post(t.reviewer.token, `/versions/${id}/review/submit`);
    expect(
      (await post(t.editor.token, `/versions/${id}/approve`, { reason: 'reviewed' })).status,
    ).toBe(200);
    const shipped = await post(t.editor.token, `/versions/${id}/publish`, { reason: 'ship it' });
    expect(shipped.status).toBe(200);

    // The revoked original stays rejected and unpublishable.
    expect((await version(t, revoked))['state']).toBe('rejected');
    expect(
      (await post(t.editor.token, `/versions/${revoked}/publish`, { reason: 'ship it' })).status,
    ).toBe(409);
    const releases = (await kit.get(`${base}/releases`, t.editor.token)).body.releases as {
      versionId: string;
    }[];
    expect(releases.map((r) => r.versionId)).toEqual([id]);
  });
});
