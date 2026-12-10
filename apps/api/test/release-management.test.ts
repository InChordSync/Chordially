import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staffKit } from './staff-kit';
import { FakeClock, UNIT_DIR, correctResponse, items as publicItems, startApp } from './helpers';

const url = process.env['TEST_DATABASE_URL'];
const UNIT = 'mathematics.quadratic-equations';
const base = '/v1/studio/subjects/mathematics';
const learner = `/v1/content/mathematics/${UNIT}`;
const read = (f: string) => JSON.parse(readFileSync(join(UNIT_DIR, f), 'utf8'));
const golden = (label: string) => ({
  unit: { ...read('unit.json'), packVersion: label },
  items: read('items.json') as { id: string; objectiveId: string }[],
  lessons: read('lessons.json'),
  workedExamples: read('worked-examples.json'),
  misconceptions: read('misconceptions.json'),
});
const answers = () =>
  Object.fromEntries(
    publicItems.filter((i) => i.bank === 'main').map((i) => [i.id, correctResponse(i.id)]),
  );

type Ctx = Awaited<ReturnType<typeof startApp>>;
interface Member {
  id: string;
  token: string;
}

/**
 * Studio release management (publish, promote, withdraw, roll back) on the server: the gates, the stale-pointer and
 * duplicate checks, the two-person rule for production, and immutable history. Runs on the memory store, and on
 * PostgreSQL when TEST_DATABASE_URL is set, where the checks run inside the transaction under the unit's lock.
 */
const stores: [string, Record<string, string>][] = [
  ['memory', { STORE: 'memory' }],
  ...(url
    ? [['postgresql', { STORE: 'prisma', DATABASE_URL: url }] as [string, Record<string, string>]]
    : []),
];

describe.each(stores)('Studio release management (%s)', (_name, store) => {
  let ctx: Ctx;
  let kit: ReturnType<typeof staffKit>;
  let t: {
    admin: string;
    author: Member;
    reviewer: Member;
    editor: Member;
    /** An editor who authors content: holds content.publish, but never for their own work. */
    authorEditor: Member;
  };
  const run = randomUUID().slice(0, 8);
  const admin = { email: `admin-${run}@chordially.test`, password: 'correct-horse-battery' };

  beforeAll(async () => {
    const clock = new FakeClock();
    ctx = await startApp(
      {
        ...store,
        BOOTSTRAP_ADMIN_EMAIL: admin.email,
        BOOTSTRAP_ADMIN_PASSWORD: admin.password,
        CONTENT_SEED_DIR: '',
      },
      clock,
    );
    kit = staffKit(() => ctx, clock);
    const a = await kit.signIn(admin.email, admin.password);
    const mk = (role: string, name = role) =>
      kit.staffWith(a, `${name}-${run}@chordially.test`, role, 'mathematics');
    t = {
      admin: a,
      author: await mk('author'),
      reviewer: await mk('reviewer'),
      editor: await mk('editor'),
      authorEditor: await mk('editor', 'author-editor'),
    };
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  const act = (token: string, id: string, action: string, reason = 'lifecycle step') =>
    kit.post(`${base}/versions/${id}/${action}`, token, { reason });
  const state = async () => (await kit.get(`${base}/releases`, t.editor.token)).body;
  const live = async (env: string) =>
    (
      (await state()).pointers as {
        unitId: string;
        environment: string;
        releaseId: string | null;
      }[]
    ).find((p) => p.unitId === UNIT && p.environment === env)?.releaseId ?? null;

  /** Draft by `author`, blind solve and clean review by the reviewer, approved by the reviewer. */
  async function approved(label: string, author: Member = t.author) {
    const created = await kit.post(`${base}/versions`, author.token, {
      source: golden(`${label}-${run}`),
      reason: 'new content',
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect((await act(author.token, id, 'submit')).status).toBe(200);
    await kit.post(`${base}/versions/${id}/blind-solves`, t.reviewer.token, { answers: answers() });
    await kit.post(`${base}/versions/${id}/review`, t.reviewer.token);
    expect((await kit.post(`${base}/versions/${id}/review/submit`, t.reviewer.token)).status).toBe(
      200,
    );
    expect((await act(t.reviewer.token, id, 'approve')).status).toBe(200);
    return id;
  }
  async function published(label: string, author: Member = t.author) {
    const id = await approved(label, author);
    const res = await act(t.editor.token, id, 'publish', 'release candidate');
    expect(res.status).toBe(200);
    return { id, releaseId: res.body.releaseId as string, sequence: res.body.sequence as number };
  }
  const promote = (token: string, releaseId: string, expectedProductionReleaseId?: string | null) =>
    kit.post(`${base}/promote`, token, {
      unitId: UNIT,
      releaseId,
      reason: 'staging smoke test passed',
      ...(expectedProductionReleaseId !== undefined ? { expectedProductionReleaseId } : {}),
    });
  const rollback = (
    token: string,
    environment: string,
    releaseId: string,
    expectedReleaseId?: string | null,
  ) =>
    kit.post(`${base}/rollback`, token, {
      unitId: UNIT,
      environment,
      releaseId,
      reason: 'restore earlier content',
      ...(expectedReleaseId !== undefined ? { expectedReleaseId } : {}),
    });

  it('two staff take a version from draft to staging and production, and learners receive it', async () => {
    const id = await approved('flow');
    // Server-computed eligibility: the author is refused by the two-person rule, the editor may publish.
    const mine = (await kit.get(`${base}/versions/${id}/publication`, t.author.token)).body;
    expect(mine).toMatchObject({ eligible: false, state: 'approved', readiness: [] });
    expect(mine.reasons).toContain('two_person_rule');
    const pub = await kit.get(`${base}/versions/${id}/publication`, t.editor.token);
    expect(pub.headers['cache-control']).toBe('no-store');
    expect(pub.body).toMatchObject({
      eligible: true,
      reasons: [],
      validation: { ok: true },
      cleanReviews: 1,
      openBlockingFindings: 0,
      releases: [],
      environments: { staging: true, production: true },
    });
    expect(JSON.stringify(pub.body)).not.toContain(t.reviewer.id);

    const before = await live('staging');
    const res = await act(t.editor.token, id, 'publish', 'release candidate');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'published', releaseId: expect.any(String) });
    expect(res.body.sequence).toBeGreaterThan(0);
    expect(await live('staging')).toBe(res.body.releaseId);
    const after = (await kit.get(`${base}/versions/${id}/publication`, t.editor.token)).body;
    expect(after.staging).toMatchObject({ releaseId: res.body.releaseId, versionId: id });
    expect(after.reasons[0]).toMatch(/^invalid_transition/);

    const prod = await live('production');
    expect((await promote(t.editor.token, res.body.releaseId, prod)).status).toBe(204);
    expect(await live('production')).toBe(res.body.releaseId);
    const manifest = await ctx.http().get(`${learner}/manifest`);
    expect(manifest.status).toBe(200);
    expect(manifest.body.release).toMatchObject({
      id: res.body.releaseId,
      environment: 'production',
      sequence: res.body.sequence,
    });

    const history = await kit.get(`${base}/releases/history?unitId=${UNIT}`, t.reviewer.token);
    expect(history.status).toBe(200);
    expect(history.body.moves.slice(0, 2)).toMatchObject([
      {
        environment: 'production',
        from: prod,
        to: res.body.releaseId,
        cause: 'promote',
        actorId: t.editor.id,
        reason: 'staging smoke test passed',
      },
      { environment: 'staging', from: before, to: res.body.releaseId, cause: 'publish' },
    ]);
  });

  it('refuses publication and promotion to the wrong people, and without MFA', async () => {
    const { releaseId } = await published('people', t.authorEditor);
    // The author of the content never makes it public, even holding content.publish.
    const own = await promote(t.authorEditor.token, releaseId);
    expect(own.status).toBe(403);
    expect(own.body.title).toBe('two_person_rule');
    // A reviewer has no content.publish.
    expect((await promote(t.reviewer.token, releaseId)).status).toBe(403);
    // A session that has not passed MFA is refused before anything is read.
    const login = await kit.post('/v1/staff/login', null, {
      email: `editor-${run}@chordially.test`,
      password: 'a-long-password-1',
    });
    const pending = login.body.sessionToken as string;
    expect((await promote(pending, releaseId)).status).toBe(403);
    expect((await kit.get(`${base}/versions/x/publication`, pending)).status).toBe(403);
    expect((await promote(t.editor.token, releaseId)).status).toBe(204);
  });

  it('refuses unapproved versions and explains why', async () => {
    const created = await kit.post(`${base}/versions`, t.author.token, {
      source: golden(`draft-${run}`),
      reason: 'draft only',
    });
    const id = created.body.id as string;
    const pub = (await kit.get(`${base}/versions/${id}/publication`, t.editor.token)).body;
    expect(pub.eligible).toBe(false);
    expect(pub.reasons).toEqual(['invalid_transition:draft->publish']);
    const refused = await act(t.editor.token, id, 'publish');
    expect(refused.status).toBe(409);

    // Readiness problems are reported, not worked out in the browser: six QE7 questions filed under QE4.
    const src = golden(`thin-${run}`);
    const moved = new Set(['Q7.6', 'Q7.7', 'Q7.8', 'Q7.9', 'Q7.10', 'Q7.11']);
    src.items = src.items.map((i) => (moved.has(i.id) ? { ...i, objectiveId: 'QE4' } : i));
    const thin = await kit.post(`${base}/versions`, t.author.token, {
      source: src,
      reason: 'thin objective',
    });
    const r = (await kit.get(`${base}/versions/${thin.body.id}/publication`, t.editor.token)).body;
    expect(r.reasons).toEqual(['invalid_transition:draft->publish']);
    expect(r.readiness.join(' ')).toMatch(/QE7/);
  });

  it('a stale production pointer, or a release no longer on staging, refuses promotion and changes nothing', async () => {
    const a = await published('stale-a');
    const prodBefore = await live('production');
    const stale = await promote(t.editor.token, a.releaseId, randomUUID());
    expect(stale.status).toBe(409);
    expect(stale.body.title).toBe('pointer_moved');
    expect(await live('production')).toBe(prodBefore);

    const b = await published('stale-b');
    const old = await promote(t.editor.token, a.releaseId, prodBefore);
    expect(old.status).toBe(409);
    expect(old.body.title).toBe('release_not_on_staging');
    expect((await promote(t.editor.token, b.releaseId, prodBefore)).status).toBe(204);
  });

  it('duplicate and concurrent publish and promote: exactly one succeeds, and one release is recorded', async () => {
    const id = await approved('dup');
    const twice = await Promise.all([
      act(t.editor.token, id, 'publish'),
      act(t.editor.token, id, 'publish'),
    ]);
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    const releases = ((await state()).releases as { versionId: string; id: string }[]).filter(
      (r) => r.versionId === id,
    );
    expect(releases).toHaveLength(1);

    const prod = await live('production');
    const promotes = await Promise.all([
      promote(t.editor.token, releases[0]!.id, prod),
      promote(t.editor.token, releases[0]!.id, prod),
    ]);
    expect(promotes.map((r) => r.status).sort()).toEqual([204, 409]);
    const moves = (await kit.get(`${base}/releases/history?unitId=${UNIT}`, t.editor.token)).body
      .moves as { to: string; environment: string }[];
    expect(
      moves.filter((m) => m.environment === 'production' && m.to === releases[0]!.id),
    ).toHaveLength(1);
  });

  it('rollback is a new release: history is never rewritten, and production only goes back', async () => {
    const v1 = await published('rb-1');
    expect((await promote(t.editor.token, v1.releaseId)).status).toBe(204);
    const v2 = await published('rb-2');
    expect((await promote(t.editor.token, v2.releaseId)).status).toBe(204);
    const snapshot = JSON.stringify(
      ((await state()).releases as { id: string }[]).filter((r) =>
        [v1.releaseId, v2.releaseId].includes(r.id),
      ),
    );

    // Forward in production is a promotion, never a rollback.
    const v3 = await published('rb-3');
    const forward = await rollback(t.editor.token, 'production', v3.releaseId);
    expect(forward.status).toBe(409);
    expect(forward.body.title).toBe('not_older_than_production_use_promote');
    // A stale view of production is refused.
    const stale = await rollback(t.editor.token, 'production', v1.releaseId, v1.releaseId);
    expect(stale.body.title).toBe('pointer_moved');

    const back = await rollback(t.editor.token, 'production', v1.releaseId, v2.releaseId);
    expect(back.status).toBe(200);
    expect(back.body.sequence).toBeGreaterThan(v3.sequence);
    expect(await live('production')).toBe(back.body.releaseId);
    const after = (await state()).releases as {
      id: string;
      restoresReleaseId: string | null;
      versionId: string;
    }[];
    expect(JSON.stringify(after.filter((r) => [v1.releaseId, v2.releaseId].includes(r.id)))).toBe(
      snapshot,
    );
    expect(after.find((r) => r.id === back.body.releaseId)).toMatchObject({
      restoresReleaseId: v1.releaseId,
      versionId: v1.id,
    });
    const served = (await ctx.http().get(`${learner}/manifest`)).body;
    expect(served.release).toMatchObject({ id: back.body.releaseId, sequence: back.body.sequence });
    const again = await rollback(t.editor.token, 'production', v1.releaseId);
    expect(again.body.title).toBe('already_live');
    const moves = (await kit.get(`${base}/releases/history?unitId=${UNIT}`, t.editor.token)).body
      .moves;
    expect(moves[0]).toMatchObject({
      environment: 'production',
      from: v2.releaseId,
      to: back.body.releaseId,
      cause: 'rollback',
      reason: 'restore earlier content',
    });
  });

  it("production rollback to an author's own content is refused; staging rollback is not", async () => {
    const mine = await published('own-1', t.authorEditor);
    expect((await promote(t.editor.token, mine.releaseId)).status).toBe(204);
    const next = await published('own-2');
    expect((await promote(t.editor.token, next.releaseId)).status).toBe(204);
    const own = await rollback(t.authorEditor.token, 'production', mine.releaseId);
    expect(own.status).toBe(403);
    expect(own.body.title).toBe('two_person_rule');
    expect((await rollback(t.authorEditor.token, 'staging', mine.releaseId)).status).toBe(200);
  });

  it('withdrawal retires releases, falls back with a new release, and keeps every record', async () => {
    const keep = await published('wd-keep');
    expect((await promote(t.editor.token, keep.releaseId)).status).toBe(204);
    const bad = await published('wd-bad');
    expect((await promote(t.editor.token, bad.releaseId)).status).toBe(204);
    const count = ((await state()).releases as unknown[]).length;

    const res = await act(t.editor.token, bad.id, 'withdraw', 'wrong key in Q2.3');
    expect(res.status).toBe(200);
    const after = (await state()).releases as {
      id: string;
      withdrawnAt: string | null;
      restoresReleaseId: string | null;
    }[];
    expect(after.length).toBe(count + 1); // nothing removed; one restoring release added
    expect(after.find((r) => r.id === bad.releaseId)?.withdrawnAt).not.toBeNull();
    const fallback = await live('production');
    expect(after.find((r) => r.id === fallback)?.restoresReleaseId).toBe(keep.releaseId);
    expect(
      (await ctx.http().get(`${learner}/releases/${bad.releaseId}/files/unit.json`)).status,
    ).toBe(410);
    // A withdrawn release can be neither promoted nor restored.
    expect((await rollback(t.editor.token, 'staging', bad.releaseId)).body.title).toBe(
      'release_withdrawn',
    );
    const moves = (await kit.get(`${base}/releases/history?unitId=${UNIT}`, t.editor.token)).body
      .moves as { cause: string; from: string }[];
    expect(moves.filter((m) => m.cause === 'withdraw').map((m) => m.from)).toContain(bad.releaseId);
    const audit = (await kit.get(`/v1/console/audit?targetId=${bad.id}&limit=20`, t.admin)).body
      .events as { action: string; reason: string }[];
    expect(audit.find((e) => e.action === 'content.version.withdraw')?.reason).toBe(
      'wrong key in Q2.3',
    );
  });

  it('history needs a unit and content.read', async () => {
    expect((await kit.get(`${base}/releases/history`, t.editor.token)).status).toBe(400);
    expect((await ctx.http().get(`${base}/releases/history?unitId=${UNIT}`)).status).toBe(401);
  });
});

describe('Studio release management without a production environment', () => {
  let ctx: Ctx;
  let kit: ReturnType<typeof staffKit>;
  let editor: string;
  const run = randomUUID().slice(0, 8);

  beforeAll(async () => {
    const clock = new FakeClock();
    const admin = { email: `admin-${run}@chordially.test`, password: 'correct-horse-battery' };
    ctx = await startApp(
      {
        STORE: 'memory',
        BOOTSTRAP_ADMIN_EMAIL: admin.email,
        BOOTSTRAP_ADMIN_PASSWORD: admin.password,
        CONTENT_PRODUCTION_RELEASES: 'disabled',
      },
      clock,
    );
    kit = staffKit(() => ctx, clock);
    const a = await kit.signIn(admin.email, admin.password);
    editor = (await kit.staffWith(a, `editor-${run}@chordially.test`, 'editor', 'mathematics'))
      .token;
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  it('reports production unavailable and refuses to promote to it or roll it back', async () => {
    const st = (await kit.get(`${base}/releases`, editor)).body;
    expect(st.environments).toEqual({ staging: true, production: false });
    const seeded = (st.releases as { id: string; unitId: string }[]).find((r) => r.unitId === UNIT);
    expect(seeded).toBeDefined();
    const promote = await kit.post(`${base}/promote`, editor, {
      unitId: UNIT,
      releaseId: seeded!.id,
      reason: 'try production',
    });
    expect(promote.status).toBe(409);
    expect(promote.body.title).toBe('production_unavailable');
    const rb = await kit.post(`${base}/rollback`, editor, {
      unitId: UNIT,
      environment: 'production',
      releaseId: seeded!.id,
      reason: 'try production',
    });
    expect(rb.body.title).toBe('production_unavailable');
  });
});
