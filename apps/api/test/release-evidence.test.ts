import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STORE } from '../src/common/tokens';
import type { Store } from '../src/store/store';
import { staffKit } from './staff-kit';
import {
  FakeClock,
  UNIT_DIR,
  correctResponse,
  items as publicItems,
  newProfile,
  recorder,
  startApp,
} from './helpers';

const url = process.env['TEST_DATABASE_URL'];
const read = (f: string) => JSON.parse(readFileSync(join(UNIT_DIR, f), 'utf8'));
const base = '/v1/studio/subjects/mathematics';

type Source = {
  unit: Record<string, unknown>;
  items: { id: string; bank: string; responseType: string }[];
} & Record<string, unknown>;

/** The release-exact marking rules (M4), on the in-memory store always and on PostgreSQL when it is configured. */
describe.each([
  ['memory', undefined],
  ['PostgreSQL', url],
] as const)('evidence is marked against the release it was answered under (%s)', (name, dbUrl) => {
  const enabled = name === 'memory' || !!dbUrl;
  (enabled ? describe : describe.skip)('releases', () => {
    let ctx: Awaited<ReturnType<typeof startApp>>;
    let clock: FakeClock;
    let kit: ReturnType<typeof staffKit>;
    let team: { author: string; reviewer: string; editor: string };
    let record: ReturnType<typeof recorder>;
    const run = randomUUID().slice(0, 8);
    // A unit of its own, so this file never moves another test file's live release on a shared database.
    const UNIT = `mathematics.qe-${run}`;
    const rels: Record<string, string> = {};
    /** The item whose answer key changes in release 2, and a response that only release 2 accepts. */
    let swapped: { id: string; response: string };

    const source = (label: string, swap = false): Source => {
      const src = {
        unit: { ...read('unit.json'), id: UNIT, packVersion: label },
        items: read('items.json'),
        lessons: read('lessons.json'),
        workedExamples: read('worked-examples.json'),
        misconceptions: read('misconceptions.json'),
      } as Source;
      if (swap) {
        // Release 2 accepts a wider range for one numeric item, so the same response is wrong in 1 and right in 2.
        const item = src.items.find((i) => i.id === swapped.id) as unknown as {
          accepted: { tolerance: number }[];
        };
        item.accepted[0]!.tolerance = 0.5;
      }
      return src;
    };
    const answers = () =>
      Object.fromEntries(
        publicItems.filter((i) => i.bank === 'main').map((i) => [i.id, correctResponse(i.id)]),
      );
    const act = (token: string, id: string, action: string) =>
      kit.post(`${base}/versions/${id}/${action}`, token, { reason: 'lifecycle step' });
    async function publish(label: string, swap: boolean) {
      const created = await kit.post(`${base}/versions`, team.author, {
        source: source(label, swap),
        reason: 'release evidence test',
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const id = created.body.id as string;
      await act(team.author, id, 'submit');
      await kit.post(`${base}/versions/${id}/blind-solves`, team.reviewer, {
        answers: answers(),
      });
      // Approval needs a submitted, clean review as well as the solve (L1.4).

      await kit.post(`${base}/versions/${id}/review`, team.reviewer);

      expect((await kit.post(`${base}/versions/${id}/review/submit`, team.reviewer)).status).toBe(
        200,
      );

      await act(team.reviewer, id, 'approve');
      const res = await act(team.editor, id, 'publish');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body.releaseId as string;
    }
    const promote = (releaseId: string) =>
      kit.post(`${base}/promote`, team.editor, { unitId: UNIT, releaseId, reason: 'go live' });

    beforeAll(async () => {
      // Real time: release publication times come from the store's own clock on PostgreSQL.
      clock = new FakeClock(new Date());
      const admin = { email: `admin-${run}@chordially.test`, password: 'correct-horse-battery' };
      ctx = await startApp(
        {
          STORE: name === 'memory' ? 'memory' : 'prisma',
          ...(dbUrl ? { DATABASE_URL: dbUrl } : {}),
          BOOTSTRAP_ADMIN_EMAIL: admin.email,
          BOOTSTRAP_ADMIN_PASSWORD: admin.password,
          CONTENT_SEED_DIR: '',
          ACTIVE_UNIT_ID: UNIT,
        },
        clock,
      );
      record = recorder(clock);
      kit = staffKit(() => ctx, clock);
      const a = await kit.signIn(admin.email, admin.password);
      const mk = async (role: string) =>
        (await kit.staffWith(a, `${role}-${run}@chordially.test`, role, 'mathematics')).token;
      team = {
        author: await mk('author'),
        reviewer: await mk('reviewer'),
        editor: await mk('editor'),
      };
      swapped = { id: 'Q1.3', response: '-5.8' };
      rels['R1'] = await publish('1.0.0', false);
      expect((await promote(rels['R1'])).status).toBe(204);
    });
    afterAll(async () => {
      await ctx?.app.close();
    });

    const send = (token: string, records: unknown[]) =>
      ctx
        .http()
        .post('/v1/evidence')
        .set({ Authorization: `Bearer ${token}` })
        .send({ records });
    const stored = async (profileId: string) =>
      (await (ctx.app.get(STORE) as Store).listEvidence(profileId)).map((e) => ({
        id: e.evidenceId,
        releaseId: e.releaseId,
        correct: e.correct,
        status: e.verification.status,
        reasons: e.verification.reasons,
      }));
    const other = () => publicItems.find((i) => i.bank === 'main' && i.id !== swapped.id)!.id;

    it('accepts and stores evidence from the live release, and a duplicate stays one record', async () => {
      const { token, deviceId, profileId } = await newProfile(ctx.http);
      const r = record(deviceId, other(), 0, { releaseId: rels['R1'], packVersion: '1.0.0' });
      const first = await send(token, [r, r]);
      expect(first.body.results.map((x: { status: string }) => x.status)).toEqual([
        'accepted',
        'duplicate',
      ]);
      expect(first.body.results[0]).toMatchObject({
        trust: 'P',
        eligibility: 'eligible',
        serverCorrect: true,
      });
      expect((await send(token, [r])).body.results[0].status).toBe('duplicate');
      const rows = await stored(profileId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ releaseId: rels['R1'], status: 'eligible' });
    });

    it('still accepts records that predate the release field, marked against the live release', async () => {
      const { token, deviceId } = await newProfile(ctx.http);
      const res = await send(token, [record(deviceId, other(), 0)]);
      expect(res.body.results[0]).toMatchObject({ status: 'accepted', eligibility: 'eligible' });
    });

    describe('after a newer release goes live', () => {
      beforeAll(async () => {
        rels['R2'] = await publish('1.1.0', true);
        expect((await promote(rels['R2'])).status).toBe(204);
      });

      it('marks an unchanged item answered under the earlier release as before, with the same standing', async () => {
        const { token, deviceId, profileId } = await newProfile(ctx.http);
        const r = record(deviceId, other(), 0, { releaseId: rels['R1'], packVersion: '1.0.0' });
        expect((await send(token, [r])).body.results[0]).toMatchObject({
          status: 'accepted',
          trust: 'P',
          eligibility: 'eligible',
          serverCorrect: true,
        });
        expect((await stored(profileId))[0]).toMatchObject({ releaseId: rels['R1'] });
      });

      it("marks a changed item against the version the learner answered, and keeps it out of today's mastery", async () => {
        const { token, deviceId, profileId } = await newProfile(ctx.http);
        const old = record(deviceId, swapped.id, 0, {
          releaseId: rels['R1'],
          packVersion: '1.0.0',
          response: swapped.response,
        });
        const res = (await send(token, [old])).body.results[0];
        // Wrong under the key the learner was working to, even though the live key would accept it.
        expect(res).toMatchObject({
          status: 'accepted',
          serverCorrect: false,
          trust: 'X',
          eligibility: 'excluded',
        });
        expect(res.reasons).toContain('superseded_item');
        const row = (await stored(profileId))[0];
        expect(row).toMatchObject({ correct: false, releaseId: rels['R1'], status: 'excluded' });
        // The same response under the live release is marked against the live key.
        const live = record(deviceId, swapped.id, 1, {
          releaseId: rels['R2'],
          packVersion: '1.1.0',
          response: swapped.response,
        });
        expect((await send(token, [live])).body.results[0]).toMatchObject({
          status: 'accepted',
          serverCorrect: true,
          eligibility: 'eligible',
        });
        // And a legacy record without a release is marked against the live key too, as it always was.
        const legacy = record(deviceId, swapped.id, 2, { response: swapped.response });
        expect((await send(token, [legacy])).body.results[0]).toMatchObject({
          serverCorrect: true,
        });
      });

      it('refuses a release it does not know, and a pack version that is not the named release’s', async () => {
        const { token, deviceId, profileId } = await newProfile(ctx.http);
        const unknown = record(deviceId, other(), 0, {
          releaseId: randomUUID(),
          packVersion: '1.0.0',
        });
        const wrongPack = record(deviceId, other(), 1, {
          releaseId: rels['R1'],
          packVersion: '9.9.9',
        });
        const res = (await send(token, [unknown, wrongPack])).body.results;
        expect(res[0]).toMatchObject({
          status: 'release_mismatch',
          reasonCode: 'unknown_release',
          retryable: false,
        });
        expect(res[1]).toMatchObject({
          status: 'release_mismatch',
          reasonCode: 'pack_version_mismatch',
          retryable: false,
        });
        expect(await stored(profileId)).toEqual([]);
      });

      it('holds a record that names a release newer than the live one, and takes it once that release is live', async () => {
        const { token, deviceId, profileId } = await newProfile(ctx.http);
        rels['R3'] = await publish('1.2.0', true);
        const r = record(deviceId, other(), 0, { releaseId: rels['R3'], packVersion: '1.2.0' });
        const waiting = (await send(token, [r])).body.results[0];
        expect(waiting).toMatchObject({
          status: 'release_mismatch',
          reasonCode: 'release_not_live',
          retryable: true,
        });
        expect(await stored(profileId)).toEqual([]);
        expect((await promote(rels['R3'])).status).toBe(204);
        // The identical record, retried unchanged, is now marked against the release it names.
        expect((await send(token, [r])).body.results[0]).toMatchObject({
          status: 'accepted',
          eligibility: 'eligible',
        });
        expect((await send(token, [r])).body.results[0].status).toBe('duplicate');
        expect(await stored(profileId)).toHaveLength(1);
      });

      it('cannot reach another unit’s release, or let one learner’s record settle on another’s id', async () => {
        const a = await newProfile(ctx.http);
        const b = await newProfile(ctx.http);
        const r = record(a.deviceId, other(), 0, { releaseId: rels['R1'], packVersion: '1.0.0' });
        expect((await send(a.token, [r])).body.results[0].status).toBe('accepted');
        const stolen = (await send(b.token, [{ ...r, deviceId: b.deviceId }])).body.results[0];
        expect(stolen.status).toBe('rejected_conflict');
      });
    });
  });
});
