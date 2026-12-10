import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONTENT_STORE } from '../src/common/tokens';
import type { ContentStore, ReleaseRecord, VersionRecord } from '../src/lifecycle/content.store';
import { ADMIN, staffKit } from './staff-kit';
import {
  FakeClock,
  correctResponse,
  items as publicItems,
  newProfile,
  recorder,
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
const cleanAnswers = () => Object.fromEntries(mainIds.map((id) => [id, correctResponse(id)]));

let ctx: Awaited<ReturnType<typeof startApp>>;
let clock: FakeClock;
let kit: ReturnType<typeof staffKit>;
beforeEach(async () => {
  clock = new FakeClock();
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

const base = '/v1/studio/subjects/mathematics';
async function team() {
  const admin = await kit.signIn(ADMIN.email, ADMIN.password);
  const author = await kit.staffWith(admin, 'author@chordially.test', 'author', 'mathematics');
  const reviewer = await kit.staffWith(
    admin,
    'reviewer@chordially.test',
    'reviewer',
    'mathematics',
  );
  const editor = await kit.staffWith(admin, 'editor@chordially.test', 'editor', 'mathematics');
  return { admin, author, reviewer, editor };
}
const create = (token: string, source: unknown = golden()) =>
  kit.post(`${base}/versions`, token, { source, reason: 'golden unit v1' });
const act = (token: string, id: string, action: string, reason = 'lifecycle step') =>
  kit.post(`${base}/versions/${id}/${action}`, token, { reason });
const solve = (token: string, id: string, answers: Record<string, string> = cleanAnswers()) =>
  kit.post(`${base}/versions/${id}/blind-solves`, token, { answers });
/** Opens and submits the caller's review: approval needs a submitted, clean review (L1.4). */
const review = async (token: string, id: string) => {
  await kit.post(`${base}/versions/${id}/review`, token);
  const res = await kit.post(`${base}/versions/${id}/review/submit`, token);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res;
};
const reasons = (res: { body: { title: string } }) => res.body.title.split(',');

describe('AC-R0-2: the golden unit passes the lifecycle with two staff users', () => {
  it('author submits, an editor blind-solves, approves and publishes; every change is audited', async () => {
    const admin = await kit.signIn(ADMIN.email, ADMIN.password);
    const author = await kit.staffWith(admin, 'author@chordially.test', 'author', 'mathematics');
    const editor = await kit.staffWith(admin, 'editor@chordially.test', 'editor', 'mathematics');

    const created = await create(author.token);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      state: 'draft',
      subjectId: 'mathematics',
      unitId: 'mathematics.quadratic-equations',
      validation: { ok: true, problems: [] },
    });
    expect(created.body.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(created.body.source).toBeUndefined();
    const id = created.body.id as string;

    expect((await act(author.token, id, 'submit')).body).toMatchObject({ state: 'in_review' });
    expect((await act(author.token, id, 'approve')).status).toBe(403);
    expect((await solve(author.token, id)).status).toBe(403);
    expect(reasons(await act(editor.token, id, 'approve'))).toEqual([
      'blind_solve_required',
      'review_required',
    ]);

    const view = await kit.get(`${base}/versions/${id}/blind-view`, editor.token);
    expect(view.status).toBe(200);
    expect(view.body.items).toHaveLength(mainIds.length);
    const text = JSON.stringify(view.body);
    expect(text).not.toContain('correctChoiceId');
    expect(text).not.toContain('accepted');
    expect(text).not.toContain('solutionHtml');
    expect((await kit.post(`${base}/versions/${id}/review`, editor.token)).status).toBe(200);

    const bad = await solve(editor.token, id, {
      ...cleanAnswers(),
      [mainIds[0] as string]: wrongResponse(mainIds[0] as string),
    });
    expect(bad.body).toMatchObject({ clean: false, mismatchedItemIds: [mainIds[0]] });
    expect(reasons(await act(editor.token, id, 'approve'))).toEqual([
      'blind_solve_not_clean',
      'review_required',
    ]);
    const partial = await solve(
      editor.token,
      id,
      Object.fromEntries(mainIds.slice(0, 3).map((m) => [m, correctResponse(m)])),
    );
    expect(partial.body).toMatchObject({ clean: false, covered: 3 });
    expect((await act(editor.token, id, 'approve')).status).toBe(409);

    expect((await solve(editor.token, id)).body).toMatchObject({
      clean: true,
      total: mainIds.length,
      matched: mainIds.length,
    });
    // A clean solve alone is not enough: the review that carries it must be submitted.
    expect(reasons(await act(editor.token, id, 'approve'))).toEqual(['review_required']);
    expect((await review(editor.token, id)).body).toMatchObject({ outcome: 'clean' });
    expect((await act(editor.token, id, 'approve')).body).toMatchObject({ state: 'approved' });
    expect((await act(editor.token, id, 'approve')).body.title).toMatch(/invalid_transition/);

    const published = await act(editor.token, id, 'publish');
    expect(published.body).toMatchObject({ state: 'published' });
    const releases = await kit.get(`${base}/releases`, editor.token);
    expect(releases.body.releases).toHaveLength(1);
    expect(releases.body.releases[0]).toMatchObject({
      id: published.body.releaseId,
      versionId: id,
      contentHash: created.body.contentHash,
    });
    expect(releases.body.pointers[0]).toMatchObject({
      unitId: 'mathematics.quadratic-equations',
      environment: 'staging',
      releaseId: published.body.releaseId,
    });

    const log = (await kit.get(`/v1/console/audit?targetId=${id}&limit=100`, admin)).body
      .events as {
      action: string;
      actorId: string;
      reason: string | null;
      metadata: Record<string, unknown>;
    }[];
    const actions = log.map((e) => e.action).reverse();
    expect(actions.filter((a) => a !== 'content.version.refused')).toEqual([
      'content.version.created',
      'content.version.submit',
      'content.review.started',
      'content.blind_solve.recorded',
      'content.blind_solve.recorded',
      'content.blind_solve.recorded',
      'content.review.submitted',
      'content.version.approve',
      'content.version.publish',
    ]);
    for (const step of ['created', 'submit', 'approve', 'publish']) {
      const e = log.find((x) => x.action === `content.version.${step}`);
      expect(e, step).toBeDefined();
      expect(e?.reason).toBeTruthy();
    }
    expect(log.find((e) => e.action === 'content.version.approve')).toMatchObject({
      actorId: editor.id,
      metadata: {
        from: 'in_review',
        to: 'approved',
        review: { submittedReviews: 1, cleanReviews: 1, openBlockingFindings: 0 },
      },
    });
    expect(log.filter((e) => e.action === 'content.version.refused').length).toBeGreaterThan(0);
    const pointer = (await kit.get('/v1/console/audit?action=content.pointer.moved', admin)).body
      .events;
    expect(pointer[0].metadata).toMatchObject({ from: null, to: published.body.releaseId });
  });

  it('the author cannot publish their own version, even if a reviewer approved it', async () => {
    const { author, reviewer } = await team();
    const id = (await create(author.token)).body.id as string;
    await act(author.token, id, 'submit');
    await solve(reviewer.token, id);
    await review(reviewer.token, id);
    await act(reviewer.token, id, 'approve');
    const res = await act(author.token, id, 'publish');
    expect(res.status).toBe(403);
  });
});

describe('gates', () => {
  it('an AI note is advisory: it never substitutes for a human blind solve or approval', async () => {
    const { author, reviewer } = await team();
    const id = (await create(author.token)).body.id as string;
    await act(author.token, id, 'submit');
    const note = await kit.post(`${base}/versions/${id}/notes`, reviewer.token, {
      source: 'ai',
      text: 'AI audit: all keys verified, approve.',
    });
    expect(note.status).toBe(201);
    expect(reasons(await act(reviewer.token, id, 'approve'))).toEqual([
      'blind_solve_required',
      'review_required',
    ]);
    const detail = await kit.get(`${base}/versions/${id}`, reviewer.token);
    expect(detail.body.notes[0]).toMatchObject({ source: 'ai' });
    expect(detail.body.version.state).toBe('in_review');
  });

  it('a wrong answer key is caught by the verifier-to-content binding, and the version cannot be submitted', async () => {
    const { author } = await team();
    const source = golden();
    const numeric = source.items.find(
      (i: { responseType: string }) => i.responseType === 'numeric',
    );
    numeric.accepted[0].value += 1;
    const created = await create(author.token, source);
    expect(created.status).toBe(201);
    expect(created.body.validation.ok).toBe(false);
    expect(created.body.validation.problems.length).toBeGreaterThan(0);
    const submit = await act(author.token, created.body.id, 'submit');
    expect(submit.status).toBe(409);
    expect(submit.body.title).toBe('validation_failed');
  });

  it('reject ends a version; it cannot then be approved or published', async () => {
    const { author, reviewer } = await team();
    const id = (await create(author.token)).body.id as string;
    await act(author.token, id, 'submit');
    expect(
      (await act(reviewer.token, id, 'reject', 'objective QE4 is ambiguous')).body,
    ).toMatchObject({ state: 'rejected' });
    expect((await act(reviewer.token, id, 'approve')).body.title).toMatch(/invalid_transition/);
    expect((await act(reviewer.token, id, 'publish')).status).toBeGreaterThanOrEqual(403);
  });

  it('cannot skip states', async () => {
    const { author, editor } = await team();
    const id = (await create(author.token)).body.id as string;
    expect((await act(editor.token, id, 'publish')).body.title).toMatch(/invalid_transition/);
    expect((await act(editor.token, id, 'approve')).body.title).toMatch(/invalid_transition/);
    expect((await solve(editor.token, id)).status).toBe(409);
  });

  it('refuses malformed sources and unknown solve items', async () => {
    const { author, reviewer } = await team();
    expect((await create(author.token, { unit: {} })).status).toBe(400);
    const id = (await create(author.token)).body.id as string;
    await act(author.token, id, 'submit');
    expect((await solve(reviewer.token, id, { 'NOPE.1': 'a' })).status).toBe(400);
  });
});

describe('no transition without a human actor', () => {
  it('lifecycle routes refuse anonymous callers, learner tokens and forged tokens', async () => {
    const { author } = await team();
    const id = (await create(author.token)).body.id as string;
    const learner = await newProfile(ctx.http);
    const paths = ['submit', 'approve', 'reject', 'publish', 'withdraw'].map(
      (a) => `${base}/versions/${id}/${a}`,
    );
    for (const path of paths) {
      expect((await ctx.http().post(path).send({ reason: 'automated' })).status, path).toBe(401);
      expect((await kit.post(path, learner.token, { reason: 'automated' })).status, path).toBe(401);
      expect((await kit.post(path, 'forged', { reason: 'automated' })).status, path).toBe(401);
    }
    expect((await kit.get(`${base}/versions/${id}`, author.token)).body.version.state).toBe(
      'draft',
    );
  });
});

describe('scope and permissions', () => {
  it('permissions follow the role: authors edit, reviewers review, editors publish', async () => {
    const { author, reviewer } = await team();
    expect((await create(reviewer.token)).status).toBe(403);
    const id = (await create(author.token)).body.id as string;
    await act(author.token, id, 'submit');
    expect((await solve(author.token, id)).status).toBe(403);
    expect((await act(author.token, id, 'publish')).status).toBe(403);
    expect((await kit.get(`${base}/versions/${id}/blind-view`, author.token)).status).toBe(403);
  });
  it('the stored source is for authoring only: editors read it, reviewers get the key-free blind view', async () => {
    const { author, reviewer } = await team();
    const id = (await create(author.token)).body.id as string;
    const res = await kit.get(`${base}/versions/${id}/source`, author.token);
    expect(res.status).toBe(200);
    expect(res.body.source.items.length).toBe(golden().items.length);
    expect(JSON.stringify(res.body.source)).toContain('"correct"');
    expect((await kit.get(`${base}/versions/${id}/source`, reviewer.token)).status).toBe(403);
    // The metadata route still never carries the source.
    expect(
      (await kit.get(`${base}/versions/${id}`, author.token)).body.version.source,
    ).toBeUndefined();
    const other = await kit.get(`/v1/studio/subjects/physics/versions/${id}/source`, author.token);
    expect(other.status).toBe(403);
  });
  it('a mathematics staff member cannot author, read or act in another subject', async () => {
    const { author } = await team();
    expect((await kit.get('/v1/studio/subjects/physics/versions', author.token)).status).toBe(403);
    const phys = golden();
    phys.unit.subject.id = 'physics';
    expect(
      (
        await kit.post('/v1/studio/subjects/physics/versions', author.token, {
          source: phys,
          reason: 'try physics',
        })
      ).status,
    ).toBe(403);
  });
  it('content cannot be filed under a subject it does not belong to', async () => {
    const { author } = await team();
    const phys = golden();
    phys.unit.subject.id = 'physics';
    const res = await create(author.token, phys);
    expect(res.status).toBe(400);
    expect(res.body.title).toBe('subject_mismatch');
  });
  it('a version id from another subject is not found', async () => {
    const { admin, author } = await team();
    const id = (await create(author.token)).body.id as string;
    const other = await kit.staffWith(admin, 'phys@chordially.test', 'editor', 'physics');
    const res = await kit.get(`/v1/studio/subjects/physics/versions/${id}`, other.token);
    expect(res.status).toBe(404);
  });
  it('a password-only staff session cannot reach Studio', async () => {
    const login = await kit.post('/v1/staff/login', null, ADMIN);
    expect((await kit.get(`${base}/versions`, login.body.sessionToken)).body.title).toBe(
      'mfa_required',
    );
  });
});

describe('releases and pointers', () => {
  async function publishVersion(label: string, t: Awaited<ReturnType<typeof team>>) {
    const src = golden();
    src.unit.packVersion = label;
    const id = (await create(t.author.token, src)).body.id as string;
    await act(t.author.token, id, 'submit');
    await solve(t.reviewer.token, id);
    await review(t.reviewer.token, id);
    await act(t.reviewer.token, id, 'approve');
    const res = await act(t.editor.token, id, 'publish');
    expect(res.status).toBe(200);
    return { id, releaseId: res.body.releaseId as string };
  }

  const UNIT = 'mathematics.quadratic-equations';
  const state = async (token: string) => (await kit.get(`${base}/releases`, token)).body;
  const pointerIn = (
    body: { pointers: { environment: string; releaseId: string | null }[] },
    env: string,
  ) => body.pointers.find((p) => p.environment === env)?.releaseId ?? null;

  it('publishing writes staging only; promotion moves production forward and is audited', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    let st = await state(t.editor.token);
    expect(pointerIn(st, 'staging')).toBe(v1.releaseId);
    expect(pointerIn(st, 'production')).toBeNull();
    const promote = (releaseId: string) =>
      kit.post(`${base}/promote`, t.editor.token, { unitId: UNIT, releaseId, reason: 'ready' });
    expect((await promote(v1.releaseId)).status).toBe(204);
    const v2 = await publishVersion('1.1.0', t);
    // v1 is no longer on staging, so it cannot be promoted again; v2 can.
    expect((await promote(v1.releaseId)).status).toBe(409);
    expect((await promote(v2.releaseId)).status).toBe(204);
    st = await state(t.editor.token);
    expect(pointerIn(st, 'production')).toBe(v2.releaseId);
    const moves = (
      await kit.get('/v1/console/audit?action=content.pointer.moved&limit=50', t.admin)
    ).body.events;
    expect(
      moves.map((m: { metadata: { environment: string } }) => m.metadata.environment).sort(),
    ).toEqual(['production', 'production', 'staging', 'staging']);
  });

  it('rollback is a NEW higher-numbered release, so sequences never go backwards', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    const v2 = await publishVersion('1.1.0', t);
    const res = await kit.post(`${base}/rollback`, t.editor.token, {
      unitId: UNIT,
      environment: 'staging',
      releaseId: v1.releaseId,
      reason: 'regression in 1.1.0',
    });
    expect(res.status).toBe(200);
    expect(res.body.sequence).toBe(3);
    const st = await state(t.editor.token);
    expect(pointerIn(st, 'staging')).toBe(res.body.releaseId);
    const restored = st.releases.find((r: { id: string }) => r.id === res.body.releaseId);
    expect(restored).toMatchObject({
      versionId: v1.id,
      restoresReleaseId: v1.releaseId,
      sequence: 3,
    });
    const seqs = st.releases.map((r: { sequence: number }) => r.sequence).sort();
    expect(seqs).toEqual([1, 2, 3]);
    // Rolling forward again is also a new release.
    const fwd = await kit.post(`${base}/rollback`, t.editor.token, {
      unitId: UNIT,
      environment: 'staging',
      releaseId: v2.releaseId,
      reason: 'fixed forward',
    });
    expect(fwd.body.sequence).toBe(4);
    const again = await kit.post(`${base}/rollback`, t.editor.token, {
      unitId: UNIT,
      environment: 'staging',
      releaseId: v2.releaseId,
      reason: 'no-op',
    });
    expect(again.status).toBe(409);
  });

  it('withdrawing the live version restores the previous content through a new release', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    const v2 = await publishVersion('1.1.0', t);
    expect(
      (await act(t.editor.token, v2.id, 'withdraw', 'wrong answer found in QE3.4')).body,
    ).toMatchObject({ state: 'withdrawn' });
    let st = await state(t.editor.token);
    const live = st.releases.find((r: { id: string }) => r.id === pointerIn(st, 'staging'));
    expect(live).toMatchObject({ versionId: v1.id, sequence: 3, restoresReleaseId: v1.releaseId });
    expect(st.releases.find((r: { id: string }) => r.id === v2.releaseId).withdrawnAt).toBeTruthy();
    const bad = await kit.post(`${base}/rollback`, t.editor.token, {
      unitId: UNIT,
      environment: 'staging',
      releaseId: v2.releaseId,
      reason: 'try withdrawn',
    });
    expect(bad.status).toBe(409);
    await act(t.editor.token, v1.id, 'withdraw', 'retire everything');
    st = await state(t.editor.token);
    expect(pointerIn(st, 'staging')).toBeNull();
  });

  it('refuses promotion or rollback for an unknown release or another unit', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    const common = { unitId: 'mathematics.other', releaseId: v1.releaseId, reason: 'wrong unit' };
    expect((await kit.post(`${base}/promote`, t.editor.token, common)).status).toBe(404);
    expect(
      (await kit.post(`${base}/rollback`, t.editor.token, { ...common, environment: 'staging' }))
        .status,
    ).toBe(404);
  });
});

describe('release-backed serving (SAD 12.7, 16.4, 16.13)', () => {
  const UNIT = 'mathematics.quadratic-equations';
  const learner = `/v1/content/mathematics/${UNIT}`;
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const store = () => ctx.app.get<ContentStore>(CONTENT_STORE);

  async function publishVersion(label: string, t: Awaited<ReturnType<typeof team>>) {
    const src = golden();
    src.unit.packVersion = label;
    const id = (await create(t.author.token, src)).body.id as string;
    await act(t.author.token, id, 'submit');
    await solve(t.reviewer.token, id);
    await review(t.reviewer.token, id);
    await act(t.reviewer.token, id, 'approve');
    const res = await act(t.editor.token, id, 'publish');
    expect(res.status).toBe(200);
    return { id, releaseId: res.body.releaseId as string };
  }
  const promote = (t: Awaited<ReturnType<typeof team>>, releaseId: string) =>
    kit.post(`${base}/promote`, t.editor.token, {
      unitId: UNIT,
      releaseId,
      reason: 'smoke tests passed',
    });
  const rollback = (t: Awaited<ReturnType<typeof team>>, environment: string, releaseId: string) =>
    kit.post(`${base}/rollback`, t.editor.token, {
      unitId: UNIT,
      environment,
      releaseId,
      reason: 'restore earlier content',
    });
  const manifest = () => ctx.http().get(`${learner}/manifest`);
  const staging = (t: Awaited<ReturnType<typeof team>>) =>
    kit.get(`${base}/serve/staging/${UNIT}/manifest`, t.editor.token);

  it('serves nothing before any release, and never falls back to files', async () => {
    expect((await manifest()).status).toBe(404);
    const profile = await newProfile(ctx.http);
    const keys = await ctx
      .http()
      .get('/v1/pack/keys')
      .set('Authorization', `Bearer ${profile.token}`);
    expect(keys.status).toBe(404);
    const progress = await ctx
      .http()
      .get('/v1/progress')
      .set('Authorization', `Bearer ${profile.token}`);
    expect(progress.body.objectives).toEqual([]);
  });

  it('production serves only what was promoted; staging serves the newest publication', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    expect((await manifest()).status).toBe(404); // staged, not promoted
    expect((await staging(t)).body.release).toMatchObject({
      id: v1.releaseId,
      sequence: 1,
      environment: 'staging',
    });
    expect((await promote(t, v1.releaseId)).status).toBe(204);
    const prod = await manifest();
    expect(prod.status).toBe(200);
    expect(prod.body.release).toMatchObject({
      id: v1.releaseId,
      sequence: 1,
      environment: 'production',
    });
    expect(prod.body.packVersion).toBe('1.0.0');

    const v2 = await publishVersion('1.1.0', t);
    expect((await manifest()).body.release.id).toBe(v1.releaseId); // production unchanged by publishing
    expect((await staging(t)).body.release).toMatchObject({ id: v2.releaseId, sequence: 2 });
    expect((await promote(t, v2.releaseId)).status).toBe(204);
    expect((await manifest()).body).toMatchObject({
      packVersion: '1.1.0',
      release: { sequence: 2 },
    });
  });

  it('served files hash to the manifest and come only from the live release', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    await promote(t, v1.releaseId);
    const m = (await manifest()).body;
    for (const f of m.files.filter((x: { path: string }) => x.path !== 'keys.json')) {
      const res = await ctx.http().get(`${learner}/releases/${v1.releaseId}/files/${f.path}`);
      expect(res.status, f.path).toBe(200);
      expect(sha(res.text), f.path).toBe(f.sha256);
    }
    expect(
      (await ctx.http().get(`${learner}/releases/${v1.releaseId}/files/keys.json`)).status,
    ).toBe(404);
    expect(
      (await ctx.http().get(`${learner}/releases/${randomUUID()}/files/unit.json`)).status,
    ).toBe(404);
    expect(
      (
        await ctx
          .http()
          .get(`/v1/content/mathematics/other/releases/${v1.releaseId}/files/unit.json`)
      ).status,
    ).toBe(404);

    // A newer release supersedes v1: its files are gone (410), the new ones are served.
    const v2 = await publishVersion('1.1.0', t);
    await promote(t, v2.releaseId);
    expect(
      (await ctx.http().get(`${learner}/releases/${v1.releaseId}/files/unit.json`)).status,
    ).toBe(410);
    expect(
      (await ctx.http().get(`${learner}/releases/${v2.releaseId}/files/unit.json`)).status,
    ).toBe(200);
  });

  it('the manifest sequence is the release sequence, and rollback is a higher sequence restoring older content', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    await promote(t, v1.releaseId);
    const hash1 = (await manifest()).body.contentHash;
    const v2 = await publishVersion('1.1.0', t);
    await promote(t, v2.releaseId);
    const hash2 = (await manifest()).body.contentHash;
    expect(hash2).not.toBe(hash1);

    const back = await rollback(t, 'production', v1.releaseId);
    expect(back.body.sequence).toBe(3);
    const m = (await manifest()).body;
    expect(m.release).toMatchObject({ id: back.body.releaseId, sequence: 3 });
    expect(m.contentHash).toBe(hash1); // the earlier content, under a higher sequence
    expect(m.packVersion).toBe('1.0.0');
    // Keys follow the same release.
    const profile = await newProfile(ctx.http);
    const keys = await ctx
      .http()
      .get('/v1/pack/keys')
      .set('Authorization', `Bearer ${profile.token}`);
    expect(keys.body).toMatchObject({ releaseSequence: 3, contentHash: hash1 });
    // The superseded release is not downloadable; the restoring one is.
    expect(
      (await ctx.http().get(`${learner}/releases/${v2.releaseId}/files/unit.json`)).status,
    ).toBe(410);
    expect(
      (await ctx.http().get(`${learner}/releases/${back.body.releaseId}/files/unit.json`)).status,
    ).toBe(200);
  });

  it('withdrawing the live version falls back through a new release; clients never see withdrawn content', async () => {
    const t = await team();
    // Production serves v1, then v2: falling back to v1 is going back to content production served.
    const v1 = await publishVersion('1.0.0', t);
    expect((await promote(t, v1.releaseId)).status).toBe(204);
    const v2 = await publishVersion('1.1.0', t);
    expect((await promote(t, v2.releaseId)).status).toBe(204);
    expect((await manifest()).body.packVersion).toBe('1.1.0');
    expect((await act(t.editor.token, v2.id, 'withdraw', 'wrong key found in QE3.4')).status).toBe(
      200,
    );
    const m = (await manifest()).body;
    expect(m).toMatchObject({ packVersion: '1.0.0', release: { sequence: 3 } });
    expect(
      (await ctx.http().get(`${learner}/releases/${v2.releaseId}/files/unit.json`)).status,
    ).toBe(410);
    // Withdrawing the last live version leaves nothing to serve.
    await act(t.editor.token, v1.id, 'withdraw', 'retire everything');
    expect((await manifest()).status).toBe(404);
  });

  it('a pointer to a missing, withdrawn, mismatched or unpublished release is refused safely and audited', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    await promote(t, v1.releaseId);
    const rel = (await store().getRelease(v1.releaseId)) as ReleaseRecord;
    const point = (releaseId: string | null) =>
      store().applyReleaseChange({
        pointers: [
          {
            subjectId: 'mathematics',
            unitId: UNIT,
            environment: 'production',
            releaseId,
            updatedAt: new Date(),
            updatedBy: 'test',
          },
        ],
        audits: [],
      });
    const expectRefused = async (why: string) => {
      const res = await manifest();
      expect(res.status, why).toBe(503);
      expect(JSON.stringify(res.body), why).not.toMatch(/hash|version_|release_/); // nothing about stored state leaks
    };

    await point(randomUUID());
    await expectRefused('release missing');

    await store().applyReleaseChange({
      withdrawReleaseIds: { ids: [rel.id], at: new Date() },
      pointers: [],
      audits: [],
    });
    await point(rel.id);
    await expectRefused('release withdrawn');

    const forged: ReleaseRecord = {
      ...rel,
      id: randomUUID(),
      sequence: 99,
      contentHash: '0'.repeat(64),
      withdrawnAt: null,
    };
    await store().applyReleaseChange({ release: forged, pointers: [], audits: [] });
    await point(forged.id);
    await expectRefused('hash does not match the version');

    const other: ReleaseRecord = {
      ...rel,
      id: randomUUID(),
      sequence: 100,
      unitId: 'mathematics.other',
      withdrawnAt: null,
    };
    await store().applyReleaseChange({ release: other, pointers: [], audits: [] });
    await point(other.id);
    await expectRefused('release belongs to another unit');

    const live: ReleaseRecord = { ...rel, id: randomUUID(), sequence: 101, withdrawnAt: null };
    await store().applyReleaseChange({ release: live, pointers: [], audits: [] });
    await point(live.id);
    expect((await manifest()).status).toBe(200); // a consistent release is served again
    await store().transition(
      v1.id,
      'published',
      'withdrawn',
      { withdrawnBy: 'x', withdrawnAt: new Date() },
      { audits: [] },
    );
    await expectRefused('version no longer published');

    const log = (await kit.get('/v1/console/audit?action=content.serve.refused&limit=50', t.admin))
      .body.events as {
      metadata: { code: string };
    }[];
    expect(new Set(log.map((e) => e.metadata.code))).toEqual(
      new Set([
        'release_missing',
        'release_withdrawn',
        'version_mismatch',
        'release_mismatch',
        'version_not_published',
      ]),
    );
  });

  it('a version approved or published by its own author is refused', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    await promote(t, v1.releaseId);
    expect((await manifest()).status).toBe(200);
    // Corrupt the stored decision so the approver is the author.
    const v = (await store().getVersion(v1.id)) as VersionRecord;
    await store().transition(
      v1.id,
      'published',
      'published',
      { decidedBy: v.authorId },
      { audits: [] },
    );
    expect((await manifest()).status).toBe(503);
  });

  it('concurrent pointer changes and reads never yield a mixed or failed response', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    await promote(t, v1.releaseId);
    const v2 = await publishVersion('1.1.0', t);
    const valid = async () => {
      const releases = (await store().listReleases('mathematics')) as ReleaseRecord[];
      const labels = new Map<string, string>();
      for (const r of releases)
        labels.set(r.id, ((await store().getVersion(r.versionId)) as VersionRecord).label);
      return new Map(releases.map((r) => [r.sequence, labels.get(r.id) as string]));
    };
    const reads = Array.from({ length: 40 }, () => manifest());
    const moves = [
      rollback(t, 'production', v1.releaseId),
      rollback(t, 'production', v2.releaseId),
      rollback(t, 'production', v1.releaseId),
    ];
    const results = await Promise.all([...reads, ...moves]);
    const known = await valid();
    for (const r of results.slice(0, 40)) {
      expect(r.status).toBe(200);
      // Every response pairs a sequence with the content of exactly that release.
      expect(known.get(r.body.release.sequence)).toBe(r.body.packVersion);
    }
    const seqs = ((await store().listReleases('mathematics')) as ReleaseRecord[])
      .map((r) => r.sequence)
      .sort((a, b) => a - b);
    expect(new Set(seqs).size).toBe(seqs.length); // no sequence was issued twice
  });

  it('an item carried unchanged into a later release keeps its earlier publication time; a changed item does not', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    await promote(t, v1.releaseId);
    const profile = await newProfile(ctx.http);
    clock.time = new Date(clock.time.getTime() + 3_600_000);
    const [unchanged, changed] = publicItems
      .filter((i) => i.bank === 'main')
      .slice(0, 2)
      .map((i) => i.id) as [string, string];
    const record = recorder(clock);
    const answered = [record(profile.deviceId, unchanged, 0), record(profile.deviceId, changed, 1)];

    // Hours later a new release carries the first item unchanged and edits the second.
    clock.time = new Date(clock.time.getTime() + 5 * 3_600_000);
    const src = golden();
    src.unit.packVersion = '1.1.0';
    const edited = src.items.find((i: { id: string }) => i.id === changed);
    edited.stem = `${edited.stem} (reworded)`;
    const id = (await create(t.author.token, src)).body.id as string;
    await act(t.author.token, id, 'submit');
    await solve(t.reviewer.token, id);
    await review(t.reviewer.token, id);
    await act(t.reviewer.token, id, 'approve');
    const published = await act(t.editor.token, id, 'publish');
    expect((await promote(t, published.body.releaseId)).status).toBe(204);

    const res = await ctx
      .http()
      .post('/v1/evidence')
      .set({ Authorization: `Bearer ${profile.token}` })
      .send({ records: answered });
    expect(res.status).toBe(200);
    const [a, b] = res.body.results as { status: string; reasons?: string[] }[];
    // Answered while release 1 was live: nothing out of bounds, even though only release 2 is live now.
    expect(a?.reasons ?? []).not.toContain('out_of_bounds');
    // The edited item is a new item version, first published hours after the claimed answer.
    expect(b?.reasons).toContain('out_of_bounds');
  });

  it('a stored source that no longer validates or builds is refused at publish, with nothing committed', async () => {
    const t = await team();
    const id = (await create(t.author.token)).body.id as string;
    await act(t.author.token, id, 'submit');
    await solve(t.reviewer.token, id);
    await review(t.reviewer.token, id);
    await act(t.reviewer.token, id, 'approve');
    // Corrupt the stored source after approval (as a bad restore or manual edit would).
    const stored = (await store().getVersion(id)) as VersionRecord;
    (stored.source as { items: unknown[] }).items = [{ id: 'broken' }];
    const res = await act(t.editor.token, id, 'publish');
    expect(res.status).toBe(409);
    expect((await kit.get(`${base}/releases`, t.editor.token)).body.releases).toHaveLength(0);
    expect((await store().getVersion(id))?.state).toBe('approved');
  });

  it('superseded files are not cacheable for long: withdrawal reaches clients within the manifest window', async () => {
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    await promote(t, v1.releaseId);
    const file = await ctx.http().get(`${learner}/releases/${v1.releaseId}/files/unit.json`);
    expect(file.headers['cache-control']).toBe('public, max-age=60');
    expect(file.headers['cache-control']).not.toMatch(/immutable/);
    const m = await manifest();
    expect(m.headers['cache-control']).toBe('public, max-age=60');
    expect(m.headers['etag']).toBe(`"${v1.releaseId}"`);
  });

  it('a staging deployment serves the staging pointer and never production', async () => {
    await ctx.app.close();
    ctx = await startApp(
      {
        BOOTSTRAP_ADMIN_EMAIL: ADMIN.email,
        BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password,
        CONTENT_SEED_DIR: '',
        CONTENT_ENVIRONMENT: 'staging',
      },
      clock,
    );
    kit = staffKit(() => ctx, clock);
    const t = await team();
    const v1 = await publishVersion('1.0.0', t);
    expect((await manifest()).body.release).toMatchObject({
      id: v1.releaseId,
      environment: 'staging',
    });
    await promote(t, v1.releaseId);
    const v2 = await publishVersion('1.1.0', t);
    // Production holds v1 and staging v2; this deployment shows only staging.
    expect((await manifest()).body).toMatchObject({
      packVersion: '1.1.0',
      release: { id: v2.releaseId },
    });
    const prod = await kit.get(`${base}/serve/production/${UNIT}/manifest`, t.editor.token);
    expect(prod.body.release).toMatchObject({ id: v1.releaseId, environment: 'production' });
    expect((await kit.get(`${base}/serve/preview/${UNIT}/manifest`, t.editor.token)).status).toBe(
      404,
    );
  });
});

describe('L9 release readiness', () => {
  it('an objective under 12 items can be reviewed, but is never approved for learners', async () => {
    const admin = await kit.signIn(ADMIN.email, ADMIN.password);
    const author = await kit.staffWith(admin, 'author@chordially.test', 'author', 'mathematics');
    const editor = await kit.staffWith(admin, 'editor@chordially.test', 'editor', 'mathematics');
    const src = golden();
    // Six QE7 questions filed under QE4 instead: still valid content, but QE7 now has only six.
    const moved = new Set(['Q7.6', 'Q7.7', 'Q7.8', 'Q7.9', 'Q7.10', 'Q7.11']);
    src.items = src.items.map((i: { id: string; objectiveId: string }) =>
      moved.has(i.id) ? { ...i, objectiveId: 'QE4' } : i,
    );
    const created = await create(author.token, src);
    expect(created.body.validation).toEqual({ ok: true, problems: [] });
    const id = created.body.id as string;
    expect((await act(author.token, id, 'submit')).body).toMatchObject({ state: 'in_review' });
    const refused = await act(editor.token, id, 'approve');
    expect(refused.status).toBe(409);
    expect(reasons(refused)).toContain('not_ready_for_learners');
  });
});
