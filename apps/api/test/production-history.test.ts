import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staffKit } from './staff-kit';
import { FakeClock, UNIT_DIR, correctResponse, items as publicItems, startApp } from './helpers';

const url = process.env['TEST_DATABASE_URL'];
const base = '/v1/studio/subjects/mathematics';
const read = (f: string) => JSON.parse(readFileSync(join(UNIT_DIR, f), 'utf8'));
const answers = () =>
  Object.fromEntries(
    publicItems.filter((i) => i.bank === 'main').map((i) => [i.id, correctResponse(i.id)]),
  );

type Ctx = Awaited<ReturnType<typeof startApp>>;
interface Member {
  id: string;
  token: string;
}
interface Release {
  id: string;
  unitId: string;
  versionId: string;
  contentHash: string;
  sequence: number;
  restoresReleaseId: string | null;
  withdrawnAt: string | null;
  servedInProduction: boolean;
}
interface Published {
  id: string;
  releaseId: string;
  sequence: number;
}

/**
 * Nothing reaches production through a withdrawal or a rollback unless production legitimately served it before:
 * staging-only releases are never a production fallback or a production rollback target, whatever their number.
 * Every scenario runs on a unit of its own, so its production history is exactly what the scenario did, and every
 * check reads what the learner content API actually serves. Runs on the memory store, and on PostgreSQL when
 * TEST_DATABASE_URL is set.
 */
const stores: [string, Record<string, string>][] = [
  ['memory', { STORE: 'memory' }],
  ...(url
    ? [['postgresql', { STORE: 'prisma', DATABASE_URL: url }] as [string, Record<string, string>]]
    : []),
];

describe.each(stores)('Production history for withdrawal and rollback (%s)', (_name, store) => {
  let ctx: Ctx;
  let kit: ReturnType<typeof staffKit>;
  let t: { admin: string; author: Member; reviewer: Member; editor: Member; authorEditor: Member };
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

  /** A unit of its own for one scenario, with the content hashes that were promoted to its production. */
  function unit(tag: string) {
    const id = `mathematics.qe-${run}-${tag}`;
    const promotedHashes = new Set<string>();
    const source = (label: string) => ({
      unit: { ...read('unit.json'), id, packVersion: `${label}-${run}` },
      items: read('items.json'),
      lessons: read('lessons.json'),
      workedExamples: read('worked-examples.json'),
      misconceptions: read('misconceptions.json'),
    });
    const act = (token: string, versionId: string, action: string, reason = 'lifecycle step') =>
      kit.post(`${base}/versions/${versionId}/${action}`, token, { reason });
    const releases = async () =>
      ((await kit.get(`${base}/releases`, t.editor.token)).body.releases as Release[]).filter(
        (r) => r.unitId === id,
      );
    const pointer = async (env: string) =>
      (
        (await kit.get(`${base}/releases`, t.editor.token)).body.pointers as {
          unitId: string;
          environment: string;
          releaseId: string | null;
        }[]
      ).find((p) => p.unitId === id && p.environment === env)?.releaseId ?? null;

    const u = {
      id,
      act,
      releases,
      pointer,
      async published(label: string, author: Member = t.author): Promise<Published> {
        const created = await kit.post(`${base}/versions`, author.token, {
          source: source(label),
          reason: 'new content',
        });
        expect(created.status).toBe(201);
        const v = created.body.id as string;
        expect((await act(author.token, v, 'submit')).status).toBe(200);
        await kit.post(`${base}/versions/${v}/blind-solves`, t.reviewer.token, {
          answers: answers(),
        });
        await kit.post(`${base}/versions/${v}/review`, t.reviewer.token);
        expect(
          (await kit.post(`${base}/versions/${v}/review/submit`, t.reviewer.token)).status,
        ).toBe(200);
        expect((await act(t.reviewer.token, v, 'approve')).status).toBe(200);
        const res = await act(t.editor.token, v, 'publish', 'release candidate');
        expect(res.status).toBe(200);
        return { id: v, releaseId: res.body.releaseId, sequence: res.body.sequence };
      },
      async promote(p: Published, token = t.editor.token) {
        const res = await kit.post(`${base}/promote`, token, {
          unitId: id,
          releaseId: p.releaseId,
          reason: 'staging smoke test passed',
        });
        if (res.status === 204) {
          const rel = (await releases()).find((r) => r.id === p.releaseId)!;
          promotedHashes.add(rel.contentHash);
        }
        return res;
      },
      rollback: (
        env: string,
        releaseId: string,
        token = t.editor.token,
        expected?: string | null,
      ) =>
        kit.post(`${base}/rollback`, token, {
          unitId: id,
          environment: env,
          releaseId,
          reason: 'restore earlier content',
          ...(expected !== undefined ? { expectedReleaseId: expected } : {}),
        }),
      withdraw: (p: Published, token = t.editor.token) =>
        act(token, p.id, 'withdraw', 'wrong key found after release'),
      /**
       * What a learner of this deployment receives, read from the learner content API itself. Whatever it serves must
       * be live, must be what the production pointer names, and must carry content that went through promotion.
       */
      async learner(): Promise<Release | null> {
        const res = await ctx.http().get(`/v1/content/mathematics/${id}/manifest`);
        const prod = await pointer('production');
        if (res.status === 404) {
          expect(res.body.title).toBe('no_release');
          expect(prod).toBeNull();
          return null;
        }
        expect(res.status).toBe(200);
        const rel = (await releases()).find((r) => r.id === res.body.release.id)!;
        expect(rel.id).toBe(prod);
        expect(rel.withdrawnAt).toBeNull();
        expect(rel.servedInProduction).toBe(true);
        expect(promotedHashes.has(rel.contentHash)).toBe(true);
        return rel;
      },
      /** A pack file of a release, as a learner would request it. */
      file: (releaseId: string) =>
        ctx.http().get(`/v1/content/mathematics/${id}/releases/${releaseId}/files/unit.json`),
    };
    return u;
  }

  it('A: a release that only reached staging never becomes the production fallback', async () => {
    const u = unit('a');
    const b = await u.published('b');
    expect((await u.promote(b)).status).toBe(204);
    const c = await u.published('c'); // newer, on staging, never promoted
    expect(await u.pointer('staging')).toBe(c.releaseId);
    expect((await u.learner())?.id).toBe(b.releaseId);

    expect((await u.withdraw(b)).status).toBe(200);
    const after = await u.releases();
    // Production did not move to C, directly or through a new release restoring it; it is empty.
    expect(await u.pointer('production')).toBeNull();
    expect(after.some((r) => r.restoresReleaseId === c.releaseId)).toBe(false);
    expect(after.find((r) => r.id === c.releaseId)?.servedInProduction).toBe(false);
    expect(await u.learner()).toBeNull();
    expect((await u.file(c.releaseId)).status).not.toBe(200);
    // Staging still serves C; nothing else changed there.
    expect(await u.pointer('staging')).toBe(c.releaseId);
  });

  it('B: production falls back to a release it served before, not to newer staging content', async () => {
    const u = unit('b');
    const a = await u.published('a');
    expect((await u.promote(a)).status).toBe(204);
    const b = await u.published('b');
    expect((await u.promote(b)).status).toBe(204);
    const c = await u.published('c');

    expect((await u.withdraw(b)).status).toBe(200);
    const prod = await u.pointer('production');
    const restored = (await u.releases()).find((r) => r.id === prod)!;
    expect(restored.restoresReleaseId).toBe(a.releaseId);
    expect(restored.versionId).toBe(a.id);
    expect(restored.sequence).toBeGreaterThan(c.sequence);
    expect((await u.learner())?.id).toBe(prod);
    // The withdrawn release is refused to learners, and staging keeps C.
    expect((await u.file(b.releaseId)).status).toBe(410);
    expect(await u.pointer('staging')).toBe(c.releaseId);
  });

  it('C: with no release production served before, production becomes empty and learners get nothing', async () => {
    const u = unit('c');
    const x = await u.published('x');
    expect((await u.promote(x)).status).toBe(204);
    const y = await u.published('y'); // staging only
    expect((await u.withdraw(x)).status).toBe(200);
    expect(await u.pointer('production')).toBeNull();
    expect(await u.learner()).toBeNull();
    for (const id of [x.releaseId, y.releaseId]) expect((await u.file(id)).status).toBe(404);
    expect(await u.pointer('staging')).toBe(y.releaseId);
    expect((await u.releases()).every((r) => !r.restoresReleaseId)).toBe(true);
  });

  it('D: withdrawing the staging release leaves production exactly as it was', async () => {
    const u = unit('d');
    const p = await u.published('p');
    expect((await u.promote(p)).status).toBe(204);
    const s = await u.published('s');
    const moves = async () =>
      (
        await kit.get(
          `/v1/console/audit?action=content.pointer.moved&targetId=${encodeURIComponent(`mathematics/${u.id}/production`)}&limit=50`,
          t.admin,
        )
      ).body.events as unknown[];
    const before = (await moves()).length;

    expect((await u.withdraw(s)).status).toBe(200);
    expect(await u.pointer('production')).toBe(p.releaseId);
    expect((await u.learner())?.id).toBe(p.releaseId);
    expect((await moves()).length).toBe(before);
    // Staging fell back through a new release restoring what is live elsewhere.
    const st = await u.pointer('staging');
    expect((await u.releases()).find((r) => r.id === st)?.restoresReleaseId).toBe(p.releaseId);
  });

  it('E: production cannot roll back to an older release that only ever reached staging', async () => {
    const u = unit('e');
    const a = await u.published('a'); // older, staging only
    const b = await u.published('b');
    expect((await u.promote(b)).status).toBe(204);
    expect(a.sequence).toBeLessThan(b.sequence);

    const refused = await u.rollback('production', a.releaseId);
    expect(refused.status).toBe(409);
    expect(refused.body.title).toBe('not_served_in_production');
    expect(await u.pointer('production')).toBe(b.releaseId);
    expect((await u.learner())?.id).toBe(b.releaseId);
    expect((await u.releases()).some((r) => r.restoresReleaseId === a.releaseId)).toBe(false);

    // Restoring A on staging does not make it, or its restoring release, a production release either.
    const st = await u.rollback('staging', a.releaseId);
    expect(st.status).toBe(200);
    const again = await u.rollback('production', st.body.releaseId);
    expect(again.status).toBe(409);
    expect(await u.pointer('production')).toBe(b.releaseId);
  });

  it('F: production rolls back to a release it served before, through a new release', async () => {
    const u = unit('f');
    const a = await u.published('a');
    expect((await u.promote(a)).status).toBe(204);
    const b = await u.published('b');
    expect((await u.promote(b)).status).toBe(204);
    const list = await u.releases();
    expect(list.find((r) => r.id === a.releaseId)?.servedInProduction).toBe(true);

    const res = await u.rollback('production', a.releaseId, t.editor.token, b.releaseId);
    expect(res.status).toBe(200);
    expect(res.body.sequence).toBeGreaterThan(b.sequence);
    const restored = (await u.releases()).find((r) => r.id === res.body.releaseId)!;
    expect(restored).toMatchObject({ restoresReleaseId: a.releaseId, versionId: a.id });
    expect((await u.learner())?.id).toBe(res.body.releaseId);
    // Earlier records are unchanged.
    const now = await u.releases();
    for (const r of list) expect(now.find((x) => x.id === r.id)).toMatchObject(r);
  });

  it('G: withdrawing the only release empties both environments, keeps the record and is audited', async () => {
    const u = unit('g');
    const x = await u.published('x');
    expect((await u.promote(x)).status).toBe(204);
    expect((await u.withdraw(x)).status).toBe(200);
    expect(await u.pointer('staging')).toBeNull();
    expect(await u.pointer('production')).toBeNull();
    expect(await u.learner()).toBeNull();
    expect((await u.file(x.releaseId)).status).toBe(404);

    const list = await u.releases();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: x.releaseId, servedInProduction: true });
    expect(list[0]?.withdrawnAt).not.toBeNull();

    const history = (
      await kit.get(`${base}/releases/history?unitId=${encodeURIComponent(u.id)}`, t.editor.token)
    ).body.moves as {
      environment: string;
      from: string | null;
      to: string | null;
      cause: string;
    }[];
    expect(history.filter((m) => m.cause === 'withdraw')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ environment: 'staging', from: x.releaseId, to: null }),
        expect.objectContaining({ environment: 'production', from: x.releaseId, to: null }),
      ]),
    );
    const audit = (
      await kit.get(`/v1/console/audit?action=content.version.withdraw&targetId=${x.id}`, t.admin)
    ).body.events as { reason: string }[];
    expect(audit.map((e) => e.reason)).toContain('wrong key found after release');
    // Nothing can be rolled back to in production: it served only the withdrawn release.
    expect((await u.rollback('production', x.releaseId)).status).toBe(409);
  });

  it('H: withdrawal and rollback still need the publish permission and completed MFA', async () => {
    const u = unit('h');
    const a = await u.published('a');
    expect((await u.promote(a)).status).toBe(204);
    const b = await u.published('b');
    expect((await u.promote(b)).status).toBe(204);
    for (const token of [t.reviewer.token, t.author.token]) {
      expect((await u.rollback('production', a.releaseId, token)).status).toBe(403);
      expect((await u.withdraw(b, token)).status).toBe(403);
    }
    const login = await kit.post('/v1/staff/login', null, {
      email: `editor-${run}@chordially.test`,
      password: 'a-long-password-1',
    });
    const pending = login.body.sessionToken as string;
    for (const res of [
      await u.rollback('production', a.releaseId, pending),
      await u.withdraw(b, pending),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.title).toBe('mfa_required');
    }
    expect(await u.pointer('production')).toBe(b.releaseId);
    expect((await u.learner())?.id).toBe(b.releaseId);
  });

  it('I: the author never promotes their own content, nor rolls production back to it', async () => {
    const u = unit('i');
    const own = await u.published('own', t.authorEditor);
    expect((await u.promote(own, t.authorEditor.token)).status).toBe(403);
    expect((await u.promote(own)).status).toBe(204);
    const next = await u.published('next');
    expect((await u.promote(next)).status).toBe(204);
    const refused = await u.rollback('production', own.releaseId, t.authorEditor.token);
    expect(refused.status).toBe(403);
    expect(refused.body.title).toBe('two_person_rule');
    expect((await u.learner())?.id).toBe(next.releaseId);
    expect((await u.rollback('production', own.releaseId)).status).toBe(200);
  });

  it('J: concurrent production rollbacks from the same view: exactly one wins; a stale view changes nothing', async () => {
    const u = unit('j');
    const a = await u.published('a');
    expect((await u.promote(a)).status).toBe(204);
    const b = await u.published('b');
    expect((await u.promote(b)).status).toBe(204);

    const results = await Promise.all(
      [1, 2, 3].map(() => u.rollback('production', a.releaseId, t.editor.token, b.releaseId)),
    );
    const won = results.filter((r) => r.status === 200);
    expect(won).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(r.status).toBe(409);
      expect(['pointer_moved', 'release_sequence_taken_retry']).toContain(r.body.title);
    }
    expect(await u.pointer('production')).toBe(won[0]!.body.releaseId);
    expect((await u.releases()).filter((r) => r.restoresReleaseId === a.releaseId)).toHaveLength(1);
    expect((await u.learner())?.id).toBe(won[0]!.body.releaseId);

    const stale = await u.rollback('production', a.releaseId, t.editor.token, b.releaseId);
    expect(stale.status).toBe(409);
    expect(stale.body.title).toBe('pointer_moved');
    expect(await u.pointer('production')).toBe(won[0]!.body.releaseId);
  });

  it('J: a withdrawal racing a production rollback never leaves production on unpromoted content', async () => {
    const u = unit('k');
    const a = await u.published('a');
    expect((await u.promote(a)).status).toBe(204);
    const b = await u.published('b');
    expect((await u.promote(b)).status).toBe(204);
    const c = await u.published('c'); // staging only: must never reach production

    const [rb, wd] = await Promise.all([
      u.rollback('production', a.releaseId, t.editor.token, b.releaseId),
      u.withdraw(b),
    ]);
    // Either order is a valid outcome, or one is refused as stale; nothing is applied over a moved pointer.
    for (const r of [rb, wd].filter((x) => x.status !== 200)) {
      expect(r.status).toBe(409);
      expect(['pointer_moved', 'already_live', 'release_withdrawn']).toContain(r.body.title);
    }
    expect([rb, wd].some((r) => r.status === 200)).toBe(true);
    // Production serves A's content through exactly one release production served; never C.
    const prod = await u.pointer('production');
    const list = await u.releases();
    const live = list.find((r) => r.id === prod)!;
    expect(live).toMatchObject({ versionId: a.id, restoresReleaseId: a.releaseId });
    expect(
      list.filter((r) => r.restoresReleaseId === a.releaseId && r.servedInProduction),
    ).toHaveLength(1);
    expect(list.some((r) => r.versionId === c.id && r.servedInProduction)).toBe(false);
    expect((await u.learner())?.id).toBe(prod);
  });
});
