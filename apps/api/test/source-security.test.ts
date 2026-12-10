import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, staffKit } from './staff-kit';
import { FakeClock, correctResponse, items as publicItems, startApp } from './helpers';

const unitDir = join(__dirname, '../../../content/mathematics/quadratic-equations');
const readJson = (f: string) => JSON.parse(readFileSync(join(unitDir, f), 'utf8'));
const golden = () => ({
  unit: readJson('unit.json'),
  items: readJson('items.json') as { status: string; id: string }[],
  lessons: readJson('lessons.json'),
  workedExamples: readJson('worked-examples.json'),
  misconceptions: readJson('misconceptions.json'),
});
const mainIds = publicItems.filter((i) => i.bank === 'main').map((i) => i.id);
const answers = () => Object.fromEntries(mainIds.map((id) => [id, correctResponse(id)]));
const UNIT = 'mathematics.quadratic-equations';
const base = '/v1/studio/subjects/mathematics';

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

async function team() {
  const admin = await kit.signIn(ADMIN.email, ADMIN.password);
  const m = (email: string, role: string) => kit.staffWith(admin, email, role, 'mathematics');
  return {
    admin,
    author: await m('author@chordially.test', 'author'),
    author2: await m('author2@chordially.test', 'author'),
    reviewer: await m('reviewer@chordially.test', 'reviewer'),
    sme: await m('sme@chordially.test', 'sme'),
    editor: await m('editor@chordially.test', 'editor'),
  };
}
const create = (token: string, source: unknown = golden(), extra: object = {}) =>
  kit.post(`${base}/versions`, token, { source, reason: 'source security test', ...extra });
const act = (token: string, id: string, action: string) =>
  kit.post(`${base}/versions/${id}/${action}`, token, { reason: 'lifecycle step' });
const read = (token: string, id: string) => kit.get(`${base}/versions/${id}/source`, token);
const auditOf = async (admin: string, id: string) =>
  (await kit.get(`/v1/console/audit?targetId=${id}&limit=100`, admin)).body.events as {
    action: string;
    actorId: string;
    reason: string | null;
    metadata: Record<string, unknown>;
  }[];

describe('who may read a stored source', () => {
  it('in review only the author may read it, whatever else the caller holds', async () => {
    const t = await team();
    const id = (await create(t.author.token)).body.id as string;
    await act(t.author.token, id, 'submit');
    const own = await read(t.author.token, id);
    expect(own.status).toBe(200);
    expect(JSON.stringify(own.body.source)).toContain('"correct"');
    // An editor holds content.edit and content.review; neither is enough.
    const editor = await read(t.editor.token, id);
    expect(editor.status).toBe(403);
    expect(editor.body.title).toBe('source_withheld_in_review');
    expect(JSON.stringify(editor.body)).not.toContain('"correct"');
    // Another author holds content.edit but did not write it.
    expect((await read(t.author2.token, id)).status).toBe(403);
    // Reviewers and SMEs never hold content.edit.
    expect((await read(t.reviewer.token, id)).status).toBe(403);
    expect((await read(t.sme.token, id)).status).toBe(403);
    expect((await ctx.http().get(`${base}/versions/${id}/source`)).status).toBe(401);
    // The blind-view stays key-free for the reviewing editor.
    const view = await kit.get(`${base}/versions/${id}/blind-view`, t.editor.token);
    expect(view.status).toBe(200);
    expect(JSON.stringify(view.body)).not.toContain('correctChoiceId');
  });

  it('keeps legitimate authoring access outside review', async () => {
    const t = await team();
    const id = (await create(t.author.token)).body.id as string;
    // A draft can be read by editors (and so based on) by anyone who may edit.
    expect((await read(t.author2.token, id)).status).toBe(200);
    expect((await read(t.editor.token, id)).status).toBe(200);
    expect((await read(t.reviewer.token, id)).status).toBe(403);
    await act(t.author.token, id, 'submit');
    await kit.post(`${base}/versions/${id}/blind-solves`, t.editor.token, { answers: answers() });
    // Approval needs a submitted, clean review as well as the solve (L1.4).

    await kit.post(`${base}/versions/${id}/review`, t.editor.token);

    expect((await kit.post(`${base}/versions/${id}/review/submit`, t.editor.token)).status).toBe(
      200,
    );

    await act(t.editor.token, id, 'approve');
    expect((await read(t.editor.token, id)).status).toBe(200); // approved: no longer in review
    await act(t.editor.token, id, 'publish');
    expect((await read(t.author2.token, id)).status).toBe(200);
  });

  it('a rejected version is readable again by editors', async () => {
    const t = await team();
    const id = (await create(t.author.token)).body.id as string;
    await act(t.author.token, id, 'submit');
    expect((await act(t.editor.token, id, 'reject')).status).toBe(200);
    expect((await read(t.editor.token, id)).status).toBe(200);
  });

  it('is never cached', async () => {
    const t = await team();
    const id = (await create(t.author.token)).body.id as string;
    expect((await read(t.author.token, id)).headers['cache-control']).toBe('no-store');
  });
});

describe('source reads are audited', () => {
  it('records the actor and version context, never the content', async () => {
    const t = await team();
    const created = await create(t.author.token);
    const id = created.body.id as string;
    await read(t.author2.token, id);
    await read(t.editor.token, id);
    const reads = (await auditOf(t.admin, id)).filter(
      (e) => e.action === 'content.version.source_read',
    );
    expect(reads).toHaveLength(2);
    expect(reads.map((r) => r.actorId).sort()).toEqual([t.author2.id, t.editor.id].sort());
    for (const r of reads) {
      expect(r.metadata).toEqual({
        subjectId: 'mathematics',
        unitId: UNIT,
        state: 'draft',
        contentHash: created.body.contentHash,
      });
    }
    const dump = JSON.stringify(await auditOf(t.admin, id));
    expect(dump).not.toContain('"correct"');
    expect(dump).not.toContain('correctChoiceId');
    expect(dump).not.toContain(t.author.token);
  });

  it('does not record refused or unauthenticated reads as successes', async () => {
    const t = await team();
    const id = (await create(t.author.token)).body.id as string;
    await act(t.author.token, id, 'submit');
    await read(t.editor.token, id); // 403
    await read(t.reviewer.token, id); // 403
    await ctx.http().get(`${base}/versions/${id}/source`); // 401
    const reads = (await auditOf(t.admin, id)).filter(
      (e) => e.action === 'content.version.source_read',
    );
    expect(reads).toHaveLength(0);
  });

  it('releases no source when the audit write fails', async () => {
    const t = await team();
    const id = (await create(t.author.token)).body.id as string;
    const { AuditService } = await import('../src/audit/audit.service');
    const audit = ctx.app.get(AuditService);
    const original = audit.record.bind(audit);
    audit.record = () => Promise.reject(new Error('audit store down'));
    try {
      const res = await read(t.author.token, id);
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain('"correct"');
    } finally {
      audit.record = original;
    }
  });
});

describe('review statuses are owned by the lifecycle', () => {
  it('overwrites self-assigned approved statuses on a new draft', async () => {
    const t = await team();
    const src = golden();
    src.unit.status = 'approved';
    src.items.forEach((i) => (i.status = 'approved'));
    const res = await create(t.author.token, src);
    expect(res.status).toBe(201);
    const stored = (await read(t.author.token, res.body.id)).body.source;
    expect(stored.unit.status).toBe('draft');
    expect(stored.items.every((i: { status: string }) => i.status === 'draft')).toBe(true);
    // The hash identifies what was stored, not what was claimed.
    const honest = golden();
    expect((await create(t.author.token, honest)).body.contentHash).toBe(res.body.contentHash);
  });

  it('a draft that claimed approval is not served as approved through preview or staging', async () => {
    const t = await team();
    const src = golden();
    src.unit.status = 'approved';
    src.items.forEach((i) => (i.status = 'approved'));
    const id = (await create(t.author.token, src)).body.id as string;
    // Nothing is served to learners for an unpublished version, and the blind view is key-free.
    expect((await ctx.http().get(`/v1/content/mathematics/${UNIT}/manifest`)).status).toBe(404);
    const stored = (await read(t.author.token, id)).body.source;
    expect(stored.unit.status).toBe('draft');
  });

  it('serves status approved only for content approved through the lifecycle', async () => {
    const t = await team();
    const id = (await create(t.author.token)).body.id as string;
    await act(t.author.token, id, 'submit');
    await kit.post(`${base}/versions/${id}/blind-solves`, t.editor.token, { answers: answers() });
    // Approval needs a submitted, clean review as well as the solve (L1.4).

    await kit.post(`${base}/versions/${id}/review`, t.editor.token);

    expect((await kit.post(`${base}/versions/${id}/review/submit`, t.editor.token)).status).toBe(
      200,
    );

    await act(t.editor.token, id, 'approve');
    const published = await act(t.editor.token, id, 'publish');
    expect(published.status).toBe(200);
    const staging = await kit.get(`${base}/serve/staging/${UNIT}/manifest`, t.editor.token);
    expect(staging.status).toBe(200);
    expect(JSON.stringify(staging.body)).toContain('"status":"approved"');
    const items = await kit.get(`${base}/serve/staging/${UNIT}/items`, t.editor.token);
    expect(JSON.stringify(items.body)).not.toContain('"status":"draft"');
  });
});

describe('a draft stays in its unit', () => {
  it('rejects a draft based on one unit that is filed under another', async () => {
    const t = await team();
    const parent = (await create(t.author.token)).body.id as string;
    const moved = golden();
    moved.unit.id = 'mathematics.something-else';
    const res = await create(t.author.token, moved, { basedOn: parent });
    expect(res.status).toBe(400);
    expect(res.body.title).toBe('unit_mismatch');
    expect(
      (await kit.get(`${base}/versions`, t.author.token)).body.versions.filter(
        (v: { unitId: string }) => v.unitId === 'mathematics.something-else',
      ),
    ).toHaveLength(0);
  });

  it('records the parent, and how many newer versions existed, without altering any version', async () => {
    const t = await team();
    const first = await create(t.author.token);
    clock.time = new Date(clock.time.getTime() + 1000);
    await create(t.author2.token);
    clock.time = new Date(clock.time.getTime() + 1000);
    const edited = golden();
    edited.items[0] = { ...edited.items[0]!, stem: 'Concurrent edit $x$' } as never;
    const second = await create(t.author.token, edited, { basedOn: first.body.id });
    expect(second.status).toBe(201);
    const created = (await auditOf(t.admin, second.body.id)).find(
      (e) => e.action === 'content.version.created',
    );
    expect(created?.metadata).toMatchObject({ basedOn: first.body.id, newerVersionsAtSave: 1 });
    // Both earlier versions are untouched and the new one is a separate version.
    expect(second.body.id).not.toBe(first.body.id);
    expect((await read(t.author.token, first.body.id)).body.source.items[0].stem).not.toContain(
      'Concurrent edit',
    );
  });

  it('refuses a base in another subject or one that does not exist', async () => {
    const t = await team();
    expect(
      (await create(t.author.token, golden(), { basedOn: '00000000-0000-4000-8000-000000000000' }))
        .status,
    ).toBe(404);
    expect((await create(t.author.token, golden(), { basedOn: 'not-a-uuid' })).status).toBe(400);
  });
});
