import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, staffKit } from './staff-kit';
import {
  FakeClock,
  correctResponse,
  items as publicItems,
  newProfile,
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
    { BOOTSTRAP_ADMIN_EMAIL: ADMIN.email, BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password },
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
    expect((await act(editor.token, id, 'approve')).body.title).toBe('blind_solve_required');

    const view = await kit.get(`${base}/versions/${id}/blind-view`, editor.token);
    expect(view.status).toBe(200);
    expect(view.body.items).toHaveLength(mainIds.length);
    const text = JSON.stringify(view.body);
    expect(text).not.toContain('correctChoiceId');
    expect(text).not.toContain('accepted');
    expect(text).not.toContain('solutionHtml');

    const bad = await solve(editor.token, id, {
      ...cleanAnswers(),
      [mainIds[0] as string]: wrongResponse(mainIds[0] as string),
    });
    expect(bad.body).toMatchObject({ clean: false, mismatchedItemIds: [mainIds[0]] });
    expect((await act(editor.token, id, 'approve')).body.title).toBe('blind_solve_not_clean');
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
      'content.blind_solve.recorded',
      'content.blind_solve.recorded',
      'content.blind_solve.recorded',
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
      metadata: { from: 'in_review', to: 'approved' },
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
    expect((await act(reviewer.token, id, 'approve')).body.title).toBe('blind_solve_required');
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
