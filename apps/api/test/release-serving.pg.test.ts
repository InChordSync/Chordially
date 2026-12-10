import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staffKit, PASSWORD } from './staff-kit';
import { FakeClock, UNIT_DIR, correctResponse, items as publicItems, startApp } from './helpers';

const url = process.env['TEST_DATABASE_URL'];
const UNIT = 'mathematics.quadratic-equations';
const base = '/v1/studio/subjects/mathematics';
const learner = `/v1/content/mathematics/${UNIT}`;
const read = (f: string) => JSON.parse(readFileSync(join(UNIT_DIR, f), 'utf8'));
type Golden = { unit: Record<string, unknown>; items: { stem: string }[] } & Record<
  string,
  unknown
>;
const golden = (label: string): Golden => ({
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

/** The release-serving flow against real PostgreSQL: pointers, sequences and the serving path read what is stored. */
(url ? describe : describe.skip)('release-backed serving on PostgreSQL', () => {
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let kit: ReturnType<typeof staffKit>;
  let team: { author: string; reviewer: string; editor: string; admin: string };
  const run = randomUUID().slice(0, 8);

  beforeAll(async () => {
    const clock = new FakeClock();
    const admin = { email: `admin-${run}@chordially.test`, password: 'correct-horse-battery' };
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
    const a = await kit.signIn(admin.email, admin.password);
    const mk = (role: string) =>
      kit.staffWith(a, `${role}-${run}@chordially.test`, role, 'mathematics');
    team = {
      admin: a,
      author: (await mk('author')).token,
      reviewer: (await mk('reviewer')).token,
      editor: (await mk('editor')).token,
    };
    expect(PASSWORD).toBeTruthy();
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  it('a draft saved as a new version round-trips its source through PostgreSQL, and edits never alter the earlier version', async () => {
    const first = (
      await kit.post(`${base}/versions`, team.author, {
        source: golden(`rt-${run}-a`),
        reason: 'pg round trip',
      })
    ).body.id as string;
    const edited = golden(`rt-${run}-b`);
    (edited.items[0] as { stem: string }).stem = 'Edited stem with $x^2$.';
    const second = (
      await kit.post(`${base}/versions`, team.author, { source: edited, reason: 'pg edit' })
    ).body;
    expect(second.state).toBe('draft');
    expect(second.contentHash).not.toBe(
      (await kit.get(`${base}/versions/${first}`, team.author)).body.version.contentHash,
    );
    const a = await kit.get(`${base}/versions/${first}/source`, team.author);
    const b = await kit.get(`${base}/versions/${second.id}/source`, team.author);
    expect(a.body.source.items[0].stem).not.toContain('Edited');
    expect(b.body.source.items[0].stem).toBe('Edited stem with $x^2$.');
    expect((await kit.get(`${base}/versions/${first}/source`, team.reviewer)).status).toBe(403);
    expect((await act(team.author, second.id as string, 'submit')).status).toBe(200);
  });

  it('persists normalised statuses, withholds in-review sources and stores the source-read audit entry', async () => {
    const src = golden(`sec-${run}`) as unknown as {
      unit: { status: string };
      items: { status: string }[];
    };
    src.unit.status = 'approved';
    src.items.forEach((i) => (i.status = 'approved'));
    const created = await kit.post(`${base}/versions`, team.author, {
      source: src,
      reason: 'pg status probe',
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const draftRead = await kit.get(`${base}/versions/${id}/source`, team.editor);
    expect(draftRead.status).toBe(200);
    expect(draftRead.body.source.unit.status).toBe('draft');
    expect(draftRead.body.source.items.every((i: { status: string }) => i.status === 'draft')).toBe(
      true,
    );
    expect(draftRead.headers['cache-control']).toBe('no-store');

    await act(team.author, id, 'submit');
    // The editor holds content.edit and content.review; the source is still withheld from them.
    expect((await kit.get(`${base}/versions/${id}/source`, team.editor)).status).toBe(403);
    expect((await kit.get(`${base}/versions/${id}/source`, team.author)).status).toBe(200);

    const log = (await kit.get(`/v1/console/audit?targetId=${id}&limit=50`, team.admin)).body
      .events as { action: string; metadata: Record<string, unknown> }[];
    const reads = log.filter((e) => e.action === 'content.version.source_read');
    expect(reads).toHaveLength(2); // the editor's draft read and the author's own read
    expect(JSON.stringify(reads)).not.toContain('correct');
    expect(reads[0]?.metadata).toMatchObject({ subjectId: 'mathematics', unitId: UNIT });

    const moved = golden(`sec-${run}-moved`) as unknown as { unit: { id: string } };
    moved.unit.id = 'mathematics.elsewhere';
    const refused = await kit.post(`${base}/versions`, team.author, {
      source: moved,
      reason: 'pg unit move',
      basedOn: id,
    });
    expect(refused.status).toBe(400);
    expect(refused.body.title).toBe('unit_mismatch');
  });

  const act = (token: string, id: string, action: string) =>
    kit.post(`${base}/versions/${id}/${action}`, token, { reason: 'lifecycle step' });
  async function publish(label: string) {
    const id = (
      await kit.post(`${base}/versions`, team.author, { source: golden(label), reason: 'pg test' })
    ).body.id as string;
    await act(team.author, id, 'submit');
    await kit.post(`${base}/versions/${id}/blind-solves`, team.reviewer, { answers: answers() });
    // Approval needs a submitted, clean review as well as the solve (L1.4).

    await kit.post(`${base}/versions/${id}/review`, team.reviewer);

    expect((await kit.post(`${base}/versions/${id}/review/submit`, team.reviewer)).status).toBe(
      200,
    );

    await act(team.reviewer, id, 'approve');
    const res = await act(team.editor, id, 'publish');
    expect(res.status).toBe(200);
    return { id, releaseId: res.body.releaseId as string };
  }
  const promote = (releaseId: string) =>
    kit.post(`${base}/promote`, team.editor, {
      unitId: UNIT,
      releaseId,
      reason: 'smoke tests passed',
    });
  const rollback = (environment: string, releaseId: string) =>
    kit.post(`${base}/rollback`, team.editor, {
      unitId: UNIT,
      environment,
      releaseId,
      reason: 'restore earlier content',
    });
  const manifest = () => ctx.http().get(`${learner}/manifest`);

  it('publish, promote, serve, roll back with a higher sequence, withdraw and fall back', async () => {
    const v1 = await publish(`1.0.${run}`);
    const staged = await kit.get(`${base}/serve/staging/${UNIT}/manifest`, team.editor);
    expect(staged.body.release).toMatchObject({ id: v1.releaseId, environment: 'staging' });
    expect((await promote(v1.releaseId)).status).toBe(204);
    const m1 = (await manifest()).body;
    expect(m1.release).toMatchObject({ id: v1.releaseId, environment: 'production' });

    const v2 = await publish(`1.1.${run}`);
    expect((await manifest()).body.release.id).toBe(v1.releaseId); // publishing does not move production
    await promote(v2.releaseId);
    expect((await manifest()).body.release.sequence).toBeGreaterThan(m1.release.sequence);

    const back = await rollback('production', v1.releaseId);
    expect(back.status).toBe(200);
    const m3 = (await manifest()).body;
    expect(m3.release).toMatchObject({ id: back.body.releaseId });
    expect(m3.release.sequence).toBeGreaterThan(m1.release.sequence + 1);
    expect(m3.contentHash).toBe(m1.contentHash);
    expect(
      (await ctx.http().get(`${learner}/releases/${v2.releaseId}/files/unit.json`)).status,
    ).toBe(410);

    // Withdrawing v1 (live through the restoring release) leaves nothing earlier live, so production stops serving.
    expect((await act(team.editor, v1.id, 'withdraw')).status).toBe(200);
    const after = await manifest();
    // v2 is still published, so the fall-back restores it under a new, higher sequence.
    expect(after.status).toBe(200);
    expect(after.body.packVersion).toBe(`1.1.${run}`);
    expect(after.body.release.sequence).toBeGreaterThan(m3.release.sequence);
  });

  it('concurrent reads and pointer changes never fail or mix releases, and no sequence is issued twice', async () => {
    const v1 = await publish(`2.0.${run}`);
    await promote(v1.releaseId);
    const v2 = await publish(`2.1.${run}`);
    await promote(v2.releaseId);
    const reads = Array.from({ length: 30 }, () => manifest());
    const moves = [
      rollback('production', v1.releaseId),
      rollback('production', v2.releaseId),
      rollback('production', v1.releaseId),
    ];
    const results = await Promise.all([...reads, ...moves]);
    for (const r of results.slice(0, 30)) {
      expect(r.status).toBe(200);
      expect([`2.0.${run}`, `2.1.${run}`, `1.0.${run}`, `1.1.${run}`]).toContain(
        r.body.packVersion,
      );
    }
    for (const r of results.slice(30)) expect([200, 409]).toContain(r.status); // 409: sequence taken, retry
    const listed = (await kit.get(`${base}/releases`, team.editor)).body.releases as {
      sequence: number;
      unitId: string;
    }[];
    const seqs = listed.filter((r) => r.unitId === UNIT).map((r) => r.sequence);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('a pointer left on a withdrawn release is refused, not served', async () => {
    const v = await publish(`3.0.${run}`);
    await promote(v.releaseId);
    expect((await manifest()).status).toBe(200);
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient({ datasources: { db: { url: url as string } } });
    try {
      await db.contentRelease.update({
        where: { id: v.releaseId },
        data: { withdrawnAt: new Date() },
      });
      expect((await manifest()).status).toBe(503);
      const refused = await kit.get(
        '/v1/console/audit?action=content.serve.refused&limit=5',
        team.admin,
      );
      expect(refused.body.events[0].metadata).toMatchObject({
        code: 'release_withdrawn',
        releaseId: v.releaseId,
      });
    } finally {
      await db.$disconnect();
    }
  });
});
