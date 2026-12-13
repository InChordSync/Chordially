import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const CHEM_DIR = join(UNIT_DIR, '../../chemistry/atoms-and-the-periodic-table');
const read = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));

type Choice = { id: string; correct: boolean };
type ChemItem = { id: string; objectiveId: string; bank: string; choices: Choice[] };

/**
 * A learner can work in any unit the deployment serves, not only the one it is configured with. Keys, marking,
 * progress and lesson completions must follow the unit the learner is in.
 */
describe('several units served by one deployment', () => {
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let clock: FakeClock;
  let kit: ReturnType<typeof staffKit>;
  let team: { author: string; reviewer: string; editor: string };
  let record: ReturnType<typeof recorder>;
  const run = randomUUID().slice(0, 8);
  const UNIT_A = `mathematics.qe-${run}`;
  const UNIT_B = `chemistry.atoms-${run}`;
  const chemItems = read(CHEM_DIR, 'items.json') as ChemItem[];
  const chemKey = (id: string) =>
    (chemItems.find((i) => i.id === id) as ChemItem).choices.find((c) => c.correct)!.id;
  let releaseA = '';
  let releaseB = '';

  const sourceA = () => ({
    unit: { ...read(UNIT_DIR, 'unit.json'), id: UNIT_A, packVersion: '1.0.0' },
    items: read(UNIT_DIR, 'items.json'),
    lessons: read(UNIT_DIR, 'lessons.json'),
    workedExamples: read(UNIT_DIR, 'worked-examples.json'),
    misconceptions: read(UNIT_DIR, 'misconceptions.json'),
  });
  const sourceB = () => ({
    unit: { ...read(CHEM_DIR, 'unit.json'), id: UNIT_B, packVersion: '1.0.0' },
    items: chemItems,
    lessons: read(CHEM_DIR, 'lessons.json'),
    workedExamples: read(CHEM_DIR, 'worked-examples.json'),
    misconceptions: read(CHEM_DIR, 'misconceptions.json'),
  });

  async function publish(subject: string, unit: string, source: object, answers: object) {
    const base = `/v1/studio/subjects/${subject}`;
    const created = await kit.post(`${base}/versions`, team.author, {
      source,
      reason: 'multi-unit',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    const act = (token: string, action: string) =>
      kit.post(`${base}/versions/${id}/${action}`, token, { reason: 'lifecycle step' });
    expect((await act(team.author, 'submit')).status).toBe(200);
    await kit.post(`${base}/versions/${id}/blind-solves`, team.reviewer, { answers });
    await kit.post(`${base}/versions/${id}/review`, team.reviewer);
    expect((await kit.post(`${base}/versions/${id}/review/submit`, team.reviewer)).status).toBe(
      200,
    );
    expect((await act(team.reviewer, 'approve')).status).toBe(200);
    const published = await act(team.editor, 'publish');
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    const releaseId = published.body.releaseId as string;
    const promoted = await kit.post(`${base}/promote`, team.editor, {
      unitId: unit,
      releaseId,
      reason: 'go live',
    });
    expect(promoted.status).toBe(204);
    return releaseId;
  }

  beforeAll(async () => {
    clock = new FakeClock(new Date());
    const admin = { email: `admin-${run}@chordially.test`, password: 'correct-horse-battery' };
    ctx = await startApp(
      {
        STORE: 'memory',
        BOOTSTRAP_ADMIN_EMAIL: admin.email,
        BOOTSTRAP_ADMIN_PASSWORD: admin.password,
        CONTENT_SEED_DIR: '',
        ACTIVE_SUBJECT_ID: 'mathematics',
        ACTIVE_UNIT_ID: UNIT_A,
      },
      clock,
    );
    record = recorder(clock);
    kit = staffKit(() => ctx, clock);
    const a = await kit.signIn(admin.email, admin.password);
    const mk = async (role: string) =>
      (await kit.staffWith(a, `${role}-${run}@chordially.test`, role, '*')).token;
    team = {
      author: await mk('author'),
      reviewer: await mk('reviewer'),
      editor: await mk('editor'),
    };
    releaseA = await publish(
      'mathematics',
      UNIT_A,
      sourceA(),
      Object.fromEntries(
        publicItems.filter((i) => i.bank === 'main').map((i) => [i.id, correctResponse(i.id)]),
      ),
    );
    releaseB = await publish(
      'chemistry',
      UNIT_B,
      sourceB(),
      Object.fromEntries(chemItems.map((i) => [i.id, chemKey(i.id)])),
    );
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  const get = (token: string, path: string) =>
    ctx
      .http()
      .get(path)
      .set({ Authorization: `Bearer ${token}` });
  const send = (token: string, records: unknown[]) =>
    ctx
      .http()
      .post('/v1/evidence')
      .set({ Authorization: `Bearer ${token}` })
      .send({ records });
  const chem = (deviceId: string, itemId: string, seq: number, response = chemKey(itemId)) =>
    record(deviceId, itemId, seq, { releaseId: releaseB, packVersion: '1.0.0', response });

  it('serves the keys of the unit asked for, and of the deployment’s own unit when none is named', async () => {
    const { token } = await newProfile(ctx.http);
    const own = await get(token, '/v1/pack/keys');
    const ownManifest = (await ctx.http().get(`/v1/content/mathematics/${UNIT_A}/manifest`)).body;
    expect(own.status).toBe(200);
    expect(own.body.contentHash).toBe(ownManifest.contentHash);

    const other = await get(token, `/v1/pack/keys?subjectId=chemistry&unitId=${UNIT_B}`);
    const otherManifest = (await ctx.http().get(`/v1/content/chemistry/${UNIT_B}/manifest`)).body;
    expect(other.status).toBe(200);
    expect(other.body.contentHash).toBe(otherManifest.contentHash);
    expect(other.body.contentHash).not.toBe(own.body.contentHash);
    expect(other.body.releaseId).toBe(releaseB);
    expect(other.body.keys.map((k: { itemId: string }) => k.itemId)).toContain('C3.12');
    expect(other.body.keys).toHaveLength(chemItems.length);
  });

  it('refuses a half-named, malformed or unpublished unit', async () => {
    const { token } = await newProfile(ctx.http);
    expect((await get(token, '/v1/pack/keys?unitId=x')).status).toBe(400);
    expect((await get(token, '/v1/pack/keys?subjectId=chemistry')).status).toBe(400);
    expect((await get(token, '/v1/pack/keys?subjectId=../x&unitId=y')).status).toBe(400);
    expect((await get(token, '/v1/pack/keys?subjectId=chemistry&unitId=nothing.here')).status).toBe(
      404,
    );
  });

  it('marks an answer against the release of its own unit', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const right = chem(deviceId, 'C1.1', 0);
    const wrongChoice = ['a', 'b', 'c', 'd'].find((c) => c !== chemKey('C1.2')) as string;
    const wrong = chem(deviceId, 'C1.2', 1, wrongChoice);
    const res = await send(token, [right, wrong]);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual([
      'accepted',
      'accepted',
    ]);
    expect(res.body.results[0]).toMatchObject({ serverCorrect: true, eligibility: 'eligible' });
    expect(res.body.results[1]).toMatchObject({ serverCorrect: false });
  });

  it('does not mark an item of one unit against the release of another', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const stray = record(deviceId, 'C1.1', 0, { releaseId: releaseA, packVersion: '1.0.0' });
    const res = await send(token, [stray]);
    expect(res.body.results[0]).toMatchObject({
      status: 'unknown_item',
      reasonCode: 'unknown_item',
    });
  });

  it('shows progress for the units the learner has worked in, besides the deployment’s own', async () => {
    const { token, deviceId } = await newProfile(ctx.http);
    const before = await get(token, '/v1/progress');
    const ids = (r: { body: { objectives: { objectiveId: string }[] } }) =>
      r.body.objectives.map((o) => o.objectiveId);
    expect(ids(before).some((id) => id.startsWith('CH'))).toBe(false);
    await send(token, [chem(deviceId, 'C1.1', 0)]);
    const after = await get(token, '/v1/progress');
    expect(ids(after)).toEqual(expect.arrayContaining(['CH1', 'CH2', 'CH3', 'QE1']));
  });

  it('accepts a lesson completion in the release of another unit', async () => {
    const { token } = await newProfile(ctx.http);
    const res = await ctx
      .http()
      .put('/v1/lessons/completions')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        completions: [
          { lessonId: 'CH1', releaseId: releaseB, completedAt: new Date().toISOString() },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.rejected).toBeUndefined();
    expect(res.body.completions).toHaveLength(1);
    const bad = await ctx
      .http()
      .put('/v1/lessons/completions')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        completions: [
          { lessonId: 'QE1', releaseId: releaseB, completedAt: new Date().toISOString() },
        ],
      });
    expect(bad.body.rejected).toEqual([{ lessonId: 'QE1', reason: 'unknown_lesson' }]);
  });
});
