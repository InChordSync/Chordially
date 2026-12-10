import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STORE } from '../src/common/tokens';
import type { Store } from '../src/store/store';
import { FakeClock, mainItems, recorder, startApp } from './helpers';
import { accountSuite } from './accounts.suite';

const url = process.env['TEST_DATABASE_URL'];
const PASSWORD = 'a-long-enough-password';
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const run = randomUUID().slice(0, 8);
let n = 0;
const email = () => `pg-${run}-${(n += 1)}@example.test`;

const start = (over: Record<string, string> = {}, clock?: FakeClock) =>
  startApp({ STORE: 'prisma', DATABASE_URL: url as string, ...over }, clock);

// The whole account behaviour again, against the real database.
accountSuite('postgres', start, !!url);

/** What only a real database can show: locks, constraints, transactions and concurrent writers. */
(url ? describe : describe.skip)('learner accounts: PostgreSQL guarantees', () => {
  let ctx: Awaited<ReturnType<typeof start>>;
  let db: PrismaClient;
  let clock: FakeClock;
  let rec: ReturnType<typeof recorder>;
  const http = () => ctx.http();
  const store = () => ctx.app.get<Store>(STORE, { strict: false });

  beforeAll(async () => {
    clock = new FakeClock();
    ctx = await start({ ACCOUNT_MAX_FAILED_LOGINS: '4' }, clock);
    db = new PrismaClient({ datasourceUrl: url as string });
    rec = recorder(clock);
  });
  afterAll(async () => {
    await ctx?.app.close();
    await db?.$disconnect();
  });

  async function guest() {
    const deviceId = randomUUID();
    const res = await http().post('/v1/profiles').send({ deviceId });
    return {
      deviceId,
      token: res.body.token as string,
      secret: res.body.deviceSecret as string,
      profileId: res.body.profileId as string,
    };
  }
  async function account() {
    const res = await http().post('/v1/auth/register').send({ email: email(), password: PASSWORD });
    return {
      id: res.body.account.id as string,
      profileId: res.body.profileId as string,
      token: res.body.token as string,
    };
  }
  const evidenceFor = async (profileId: string) =>
    Number(
      (
        await db.$queryRaw<
          { n: bigint }[]
        >`SELECT count(*) AS n FROM "Evidence" WHERE "profileId" = ${profileId}::uuid`
      )[0]!.n,
    );

  it('registers one account per address when many requests race for it', async () => {
    const addr = email();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        http().post('/v1/auth/register').send({ email: addr, password: PASSWORD }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
    const rows = await db.account.count({ where: { email: addr } });
    expect(rows).toBe(1);
  });

  it('lets one guest profile go to one account when two accounts merge it at the same moment', async () => {
    const g = await guest();
    const a = await account();
    const b = await account();
    const at = clock.now();
    const results = await Promise.all([
      store().mergeGuest(a.id, g.profileId, at),
      store().mergeGuest(b.id, g.profileId, at),
      store().mergeGuest(a.id, g.profileId, at),
      store().mergeGuest(b.id, g.profileId, at),
    ]);
    const merged = results.filter((r) => r.status === 'merged');
    expect(merged).toHaveLength(1);
    const winner = await db.profileAlias.findUniqueOrThrow({
      where: { aliasProfileId: g.profileId },
    });
    expect(await db.profileAlias.count({ where: { aliasProfileId: g.profileId } })).toBe(1);
    const loserAccount = winner.accountId === a.id ? b.id : a.id;
    expect(results.filter((r) => r.status === 'refused')).toHaveLength(2);
    expect((await store().mergeGuest(loserAccount, g.profileId, at)).status).toBe('refused');
  });

  it('decides a guest profile once when a registration links it while a merge claims it', async () => {
    for (let i = 0; i < 5; i += 1) {
      const g = await guest();
      const a = await account();
      const [merge, reg] = await Promise.all([
        store().mergeGuest(a.id, g.profileId, clock.now()),
        store().createAccount(
          {
            id: randomUUID(),
            email: email(),
            passwordHash: 'x',
            failedLogins: 0,
            lockedUntil: null,
            createdAt: clock.now(),
          },
          { guestProfileId: g.profileId },
        ),
      ]);
      const aliased = await db.profileAlias.count({ where: { aliasProfileId: g.profileId } });
      const owned = await db.account.count({ where: { profileId: g.profileId } });
      // Exactly one outcome: it is somebody’s alias, or somebody’s own profile, never both and never neither.
      expect(aliased + owned).toBe(1);
      expect(merge.status === 'merged' ? 1 : 0).toBe(aliased);
      expect(reg === 'created' ? 1 : 0).toBe(owned);
    }
  });

  it('rolls an account creation back whole when it fails partway, leaving no orphan profile, and succeeds on retry', async () => {
    const addr = email();
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION l3_test_fail() RETURNS trigger AS $$
      BEGIN IF NEW."email" = '${addr}' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(
      `CREATE TRIGGER l3_test_fail BEFORE INSERT ON "Account" FOR EACH ROW EXECUTE FUNCTION l3_test_fail()`,
    );
    const profilesBefore = await db.profile.count();
    try {
      const failed = await http()
        .post('/v1/auth/register')
        .send({ email: addr, password: PASSWORD });
      expect(failed.status).toBe(500);
      expect(await db.account.count({ where: { email: addr } })).toBe(0);
      // The new profile was created in the same transaction, so it was rolled back with it.
      expect(await db.profile.count()).toBe(profilesBefore);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS l3_test_fail ON "Account"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS l3_test_fail()`);
    }
    const retry = await http().post('/v1/auth/register').send({ email: addr, password: PASSWORD });
    expect(retry.status).toBe(201);
    expect(await db.profile.count()).toBe(profilesBefore + 1);
  });

  it('rolls a merge back whole when the database refuses it, and the retry completes', async () => {
    const g = await guest();
    const a = await account();
    await http()
      .post('/v1/evidence')
      .set(bearer(g.token))
      .send({ records: [rec(g.deviceId, mainItems('QE1')[0]!.id, 0)] });
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION l3_test_fail_alias() RETURNS trigger AS $$
      BEGIN IF NEW."aliasProfileId" = '${g.profileId}'::uuid THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(
      `CREATE TRIGGER l3_test_fail_alias BEFORE INSERT ON "ProfileAlias" FOR EACH ROW EXECUTE FUNCTION l3_test_fail_alias()`,
    );
    try {
      const failed = await http()
        .post('/v1/auth/merge-device')
        .set(bearer(a.token))
        .send({ guestToken: g.token });
      expect(failed.status).toBe(500);
      expect(await db.profileAlias.count({ where: { aliasProfileId: g.profileId } })).toBe(0);
      // Nothing changed: the guest still owns its data and its credential still works.
      expect((await http().get('/v1/progress').set(bearer(g.token))).status).toBe(200);
      expect(await evidenceFor(a.profileId)).toBe(0);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS l3_test_fail_alias ON "ProfileAlias"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS l3_test_fail_alias()`);
    }
    const retry = await http()
      .post('/v1/auth/merge-device')
      .set(bearer(a.token))
      .send({ guestToken: g.token });
    expect(retry.status).toBe(200);
    expect(retry.body.status).toBe('merged');
    expect((await store().listEvidence(a.profileId)).length).toBe(1);
  });

  it('counts concurrent failed sign-ins exactly, so the lock cannot be outrun', async () => {
    const addr = email();
    await http().post('/v1/auth/register').send({ email: addr, password: PASSWORD });
    await Promise.all(
      Array.from({ length: 4 }, () =>
        http().post('/v1/auth/login').send({ email: addr, password: 'wrong-wrong-wrong' }),
      ),
    );
    const row = await db.account.findUniqueOrThrow({ where: { email: addr } });
    expect(row.lockedUntil).not.toBeNull();
    expect(
      (await http().post('/v1/auth/login').send({ email: addr, password: PASSWORD })).status,
    ).toBe(401);
  });

  it('lets exactly one of several concurrent refreshes with the same cookie win, without revoking the session', async () => {
    const reg = await http().post('/v1/auth/register').send({ email: email(), password: PASSWORD });
    const cookie = (reg.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => http().post('/v1/auth/refresh').set('Cookie', cookie)),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const winner = results.find((r) => r.status === 200)!;
    expect((await http().get('/v1/me').set(bearer(winner.body.token))).status).toBe(200);
    const next = (winner.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    expect((await http().post('/v1/auth/refresh').set('Cookie', next)).status).toBe(200);
  });

  it('stores a lesson completion once however many times and from however many devices it arrives', async () => {
    const g = await guest();
    const body = {
      completions: [
        {
          lessonId: 'QE2',
          completedAt: new Date(clock.now().getTime() - 60_000).toISOString(),
          stepsDone: 3,
        },
      ],
    };
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        http().put('/v1/lessons/completions').set(bearer(g.token)).send(body),
      ),
    );
    for (const r of results) expect(r.status).toBe(200);
    expect(await db.lessonCompletion.count({ where: { profileId: g.profileId } })).toBe(1);
  });

  it('records evidence once when a retry arrives under the account while the guest copy is still in flight', async () => {
    const g = await guest();
    const a = await account();
    const record = rec(g.deviceId, mainItems('QE3')[0]!.id, 0);
    await http()
      .post('/v1/evidence')
      .set(bearer(g.token))
      .send({ records: [record] });
    await http().post('/v1/auth/merge-device').set(bearer(a.token)).send({ guestToken: g.token });
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        http()
          .post('/v1/evidence')
          .set(bearer(a.token))
          .send({ records: [record] }),
      ),
    );
    for (const r of results) expect(r.body.results[0].status).toBe('duplicate');
    expect(await db.evidence.count({ where: { evidenceId: record.evidenceId } })).toBe(1);
  });

  it('removes every row an account owns when it is deleted, merged guests included, and none of anyone else’s', async () => {
    const a = await account();
    const g = await guest();
    const device = randomUUID();
    await http().post('/v1/devices').set(bearer(a.token)).send({ deviceId: device });
    await http()
      .post('/v1/evidence')
      .set(bearer(g.token))
      .send({ records: [rec(g.deviceId, mainItems('QE1')[0]!.id, 0)] });
    await http()
      .post('/v1/evidence')
      .set(bearer(a.token))
      .send({ records: [rec(device, mainItems('QE1')[1]!.id, 0)] });
    await http()
      .put('/v1/lessons/completions')
      .set(bearer(a.token))
      .send({
        completions: [
          { lessonId: 'QE1', completedAt: new Date(clock.now().getTime() - 1000).toISOString() },
        ],
      });
    await http().post('/v1/auth/merge-device').set(bearer(a.token)).send({ guestToken: g.token });
    const bystander = await guest();
    await http()
      .post('/v1/evidence')
      .set(bearer(bystander.token))
      .send({ records: [rec(bystander.deviceId, mainItems('QE1')[2]!.id, 0)] });

    const del = await http().delete('/v1/me').set(bearer(a.token)).send({ password: PASSWORD });
    expect(del.status).toBe(200);
    const ids = [a.profileId, g.profileId];
    const count = async (table: string, col = 'profileId') =>
      Number(
        (
          await db.$queryRawUnsafe<{ n: bigint }[]>(
            `SELECT count(*) AS n FROM "${table}" WHERE "${col}" = ANY($1::uuid[])`,
            ids,
          )
        )[0]!.n,
      );
    for (const t of [
      'Profile',
      'Device',
      'Evidence',
      'IngestBatch',
      'ProgressTransition',
      'LessonCompletion',
    ])
      expect(await count(t, t === 'Profile' ? 'id' : 'profileId'), t).toBe(0);
    expect(await count('ProfileAlias', 'aliasProfileId')).toBe(0);
    expect(await db.account.count({ where: { id: a.id } })).toBe(0);
    expect(await db.learnerSession.count({ where: { accountId: a.id } })).toBe(0);
    const orphans = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "EvidenceVerification" v LEFT JOIN "Evidence" e ON e."evidenceId" = v."evidenceId" WHERE e."evidenceId" IS NULL`;
    expect(Number(orphans[0]!.n)).toBe(0);
    expect(await evidenceFor(bystander.profileId)).toBe(1);
  });

  it('renews one device from many requests at once without changing it: same id, same owner, same secret, one device row', async () => {
    const g = await guest();
    const before = await db.device.findUniqueOrThrow({ where: { id: g.deviceId } });
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        http().post('/v1/devices/renew').send({ deviceId: g.deviceId, deviceSecret: g.secret }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
    for (const r of results) expect(r.body.profileId).toBe(g.profileId);
    const after = await db.device.findUniqueOrThrow({ where: { id: g.deviceId } });
    expect(after).toEqual(before);
    expect(await db.device.count({ where: { profileId: g.profileId } })).toBe(1);
  });

  it('gives a device id to exactly one learner when two race to link it, and the loser gains nothing', async () => {
    const a = await account();
    const b = await account();
    const id = randomUUID();
    const results = await Promise.all([
      http().post('/v1/devices').set(bearer(a.token)).send({ deviceId: id }),
      http().post('/v1/devices').set(bearer(b.token)).send({ deviceId: id }),
      http().post('/v1/devices').set(bearer(a.token)).send({ deviceId: id }),
      http().post('/v1/devices').set(bearer(b.token)).send({ deviceId: id }),
    ]);
    const owner = (await db.device.findUniqueOrThrow({ where: { id } })).profileId;
    expect([a.profileId, b.profileId]).toContain(owner);
    const winner = owner === a.profileId ? a : b;
    const loser = winner === a ? b : a;
    results.forEach((r, i) => {
      const mine = [a, b, a, b][i]!;
      expect(r.status, `request ${i}`).toBe(mine === winner ? 204 : 409);
    });
    // The loser can neither send as that device nor see it.
    const forged = rec(id, mainItems('QE1')[0]!.id, 0);
    const sent = await http()
      .post('/v1/evidence')
      .set(bearer(loser.token))
      .send({ records: [forged] });
    expect(sent.body.results[0].reasonCode).toBe('unknown_device');
    expect(await evidenceFor(loser.profileId)).toBe(0);
  });

  it('keeps an unlinked device unlinked when linking and unlinking race, and refuses its answers either way', async () => {
    const g = await guest();
    const acct = await http()
      .post('/v1/auth/register')
      .send({ email: email(), password: PASSWORD, guestToken: g.token });
    const token = acct.body.token as string;
    await Promise.all([
      http().delete(`/v1/me/devices/${g.deviceId}`).set(bearer(token)),
      http().post('/v1/devices').set(bearer(token)).send({ deviceId: g.deviceId }),
      http().post('/v1/devices').set(bearer(token)).send({ deviceId: g.deviceId }),
    ]);
    const row = await db.device.findUniqueOrThrow({ where: { id: g.deviceId } });
    expect(row.revokedAt).not.toBeNull();
    const sent = await http()
      .post('/v1/evidence')
      .set(bearer(token))
      .send({ records: [rec(g.deviceId, mainItems('QE1')[0]!.id, 0)] });
    expect(sent.body.results[0].reasonCode).toBe('device_revoked');
    expect(await evidenceFor(acct.body.profileId)).toBe(0);
  });

  it('leaves no profile and no device behind when issuing a device identity fails partway', async () => {
    const id = randomUUID();
    const profiles = () => db.profile.count();
    const before = await profiles();
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION l3_test_fail_device() RETURNS trigger AS $$
      BEGIN IF NEW."id" = '${id}'::uuid THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END;
      $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(
      `CREATE TRIGGER l3_test_fail_device BEFORE INSERT ON "Device" FOR EACH ROW EXECUTE FUNCTION l3_test_fail_device()`,
    );
    try {
      const res = await http().post('/v1/profiles').send({ deviceId: id });
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(await profiles()).toBe(before);
      expect(await db.device.count({ where: { id } })).toBe(0);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS l3_test_fail_device ON "Device"`);
    }
    // With the fault gone, the same device id is simply new: nothing half-owned blocks it.
    expect((await http().post('/v1/profiles').send({ deviceId: id })).status).toBe(201);
  });

  it('answers a repeat of held evidence from an unlinked device with the same duplicate, from many requests at once, and stores nothing twice', async () => {
    const g = await guest();
    const acct = await http()
      .post('/v1/auth/register')
      .send({ email: email(), password: PASSWORD, guestToken: g.token });
    const token = acct.body.token as string;
    const held = rec(g.deviceId, mainItems('QE1')[0]!.id, 0);
    await http()
      .post('/v1/evidence')
      .set(bearer(token))
      .send({ records: [held] });
    await http().delete(`/v1/me/devices/${g.deviceId}`).set(bearer(token));
    const replies = await Promise.all(
      Array.from({ length: 6 }, () =>
        http()
          .post('/v1/evidence')
          .set(bearer(token))
          .send({ records: [held] }),
      ),
    );
    for (const r of replies) expect(r.body.results[0].status).toBe('duplicate');
    expect(await evidenceFor(acct.body.profileId)).toBe(1);
  });

  it('settles a lost reply once however many times and from however many places it is retried at once', async () => {
    const g = await guest();
    const acct = await http()
      .post('/v1/auth/register')
      .send({ email: email(), password: PASSWORD, guestToken: g.token });
    const token = acct.body.token as string;
    const original = rec(g.deviceId, mainItems('QE1')[0]!.id, 0);
    const first = await http()
      .post('/v1/evidence')
      .set(bearer(token))
      .send({ records: [original] });
    await http().delete(`/v1/me/devices/${g.deviceId}`).set(bearer(token));
    const replacement = randomUUID();
    await http().post('/v1/devices').set(bearer(token)).send({ deviceId: replacement });
    const resent = { ...original, deviceId: replacement, deviceSeq: 0 };
    const verificationsBefore = await db.evidenceVerification.count({
      where: { evidenceId: original.evidenceId },
    });
    const replies = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        http()
          .post('/v1/evidence')
          .set(bearer(token))
          .send({ records: [i % 2 ? resent : original] }),
      ),
    );
    for (const r of replies) {
      expect(r.body.results[0].status).toBe('duplicate');
      expect(r.body.results[0].trust).toBe(first.body.results[0].trust);
    }
    expect(await evidenceFor(acct.body.profileId)).toBe(1);
    expect(
      await db.evidenceVerification.count({ where: { evidenceId: original.evidenceId } }),
    ).toBe(verificationsBefore);
    const row = await db.evidence.findUniqueOrThrow({ where: { evidenceId: original.evidenceId } });
    expect(row.deviceId).toBe(g.deviceId);
  });

  it('stores one record when the original and its re-stamped copy arrive together before either is held', async () => {
    const g = await guest();
    const acct = await http()
      .post('/v1/auth/register')
      .send({ email: email(), password: PASSWORD, guestToken: g.token });
    const token = acct.body.token as string;
    const replacement = randomUUID();
    await http().post('/v1/devices').set(bearer(token)).send({ deviceId: replacement });
    const original = rec(g.deviceId, mainItems('QE1')[0]!.id, 0);
    const resent = { ...original, deviceId: replacement, deviceSeq: 0 };
    const replies = await Promise.all(
      [original, resent, original, resent].map((r) =>
        http()
          .post('/v1/evidence')
          .set(bearer(token))
          .send({ records: [r] }),
      ),
    );
    const statuses = replies.map((r) => r.body.results[0].status as string);
    expect(statuses.filter((x) => x === 'accepted')).toHaveLength(1);
    for (const x of statuses) expect(['accepted', 'duplicate', 'rejected_conflict']).toContain(x);
    expect(await evidenceFor(acct.body.profileId)).toBe(1);
    expect(
      await db.evidenceVerification.count({ where: { evidenceId: original.evidenceId } }),
    ).toBe(1);
  });

  it('excludes, as out of bounds, an answer dated before the replacement device was registered, and leaves held evidence alone', async () => {
    const g = await guest();
    const acct = await http()
      .post('/v1/auth/register')
      .send({ email: email(), password: PASSWORD, guestToken: g.token });
    const token = acct.body.token as string;
    const held = rec(g.deviceId, mainItems('QE2')[0]!.id, 0);
    const heldRes = await http()
      .post('/v1/evidence')
      .set(bearer(token))
      .send({ records: [held] });
    const heldBefore = await db.evidenceVerification.findMany({
      where: { evidenceId: held.evidenceId },
    });
    // An answer made on the old device and never sent, then carried to a device registered a day later.
    const queued = rec(g.deviceId, mainItems('QE2')[1]!.id, 1);
    clock.advanceDays(1);
    const fresh = (
      await http()
        .post('/v1/auth/login')
        .send({ email: acct.body.account.email, password: PASSWORD })
    ).body.token as string;
    const replacement = randomUUID();
    await http().post('/v1/devices').set(bearer(fresh)).send({ deviceId: replacement });
    await db.$executeRaw`UPDATE "Device" SET "createdAt" = ${clock.now()} WHERE id = ${replacement}::uuid`;
    const res = await http()
      .post('/v1/evidence')
      .set(bearer(fresh))
      .send({ records: [{ ...queued, deviceId: replacement, deviceSeq: 0 }] });
    expect(res.body.results[0]).toMatchObject({
      status: 'accepted',
      trust: 'X',
      eligibility: 'excluded',
    });
    expect(res.body.results[0].reasons).toContain('out_of_bounds');
    // The earlier, settled answer keeps its single verification row and its verdict.
    const heldAfter = await db.evidenceVerification.findMany({
      where: { evidenceId: held.evidenceId },
    });
    expect(heldAfter).toEqual(heldBefore);
    expect(heldRes.body.results[0].status).toBe('accepted');
    expect(await evidenceFor(acct.body.profileId)).toBe(2);
  });

  it('records a progress change once however many callers computed it from the same earlier state at once', async () => {
    const g = await guest();
    const row = {
      objectiveId: 'QE1',
      fromState: 'not_started' as const,
      toState: 'learning' as const,
      reasonCode: 'x',
      trigger: 'merge',
      paramsVersion: 'p',
      at: new Date(),
    };
    await Promise.all(
      Array.from({ length: 16 }, () => store().appendTransitions(g.profileId, [row])),
    );
    expect(await db.progressTransition.count({ where: { profileId: g.profileId } })).toBe(1);
    // A later change from the new state is still recorded, and a stale repeat of the first is not.
    await store().appendTransitions(g.profileId, [
      { ...row, fromState: 'learning', toState: 'practising' },
      row,
    ]);
    expect(
      (
        await db.progressTransition.findMany({
          where: { profileId: g.profileId },
          orderBy: { id: 'asc' },
        })
      ).map((t) => t.toState),
    ).toEqual(['learning', 'practising']);
  });
});
