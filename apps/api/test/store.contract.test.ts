import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store/memory.store';
import { PrismaStore } from '../src/store/prisma.store';
import type { NewRecord, Store, VerificationRow } from '../src/store/store';

const url = process.env['TEST_DATABASE_URL'];

const verification = (over: Partial<VerificationRow> = {}): VerificationRow => ({
  rulesVersion: 'evidence-rules-1',
  verifiedAt: new Date(),
  trustLevel: 'P',
  status: 'eligible',
  reasons: [],
  lowerBound: new Date(Date.now() - 1000),
  upperBound: new Date(),
  ...over,
});
const rec = (over: Partial<NewRecord['evidence']> = {}): NewRecord => ({
  evidence: {
    evidenceId: randomUUID(),
    payloadHash: randomUUID(),
    deviceId: randomUUID(),
    deviceSeq: 0,
    itemId: 'Q1.1',
    packVersion: '1',
    releaseId: null,
    mode: 'practise',
    response: 'a',
    presentedAt: new Date(),
    claimedAt: new Date(),
    activeMs: 1000,
    deviceNow: null,
    assisted: false,
    guessed: false,
    clientMark: null,
    correct: true,
    misconceptionId: null,
    ...over,
  },
  verification: verification(),
});

/** The same contract is asserted against the in-memory and the PostgreSQL store, so they cannot drift apart. */
function contract(name: string, make: () => Store, enabled: boolean, close?: () => Promise<void>) {
  (enabled ? describe : describe.skip)(`Store contract: ${name}`, () => {
    afterAll(async () => {
      await close?.();
    });
    const store = () => stores.get(name) ?? (stores.set(name, make()), stores.get(name) as Store);

    it('registers a profile and its device', async () => {
      const profile = randomUUID();
      const device = randomUUID();
      await store().createProfile(profile, device);
      expect(await store().profileExists(profile)).toBe(true);
      expect(await store().profileExists(randomUUID())).toBe(false);
      expect(await store().deviceRegisteredAt(profile, device)).toBeInstanceOf(Date);
      expect(await store().deviceRegisteredAt(profile, randomUUID())).toBeUndefined();
      // Standing says who owns the device and whether it was unlinked; a stranger's profile sees nothing.
      expect((await store().deviceStanding(profile, device))?.revokedAt).toBeNull();
      expect(await store().deviceStanding(profile, randomUUID())).toBeUndefined();
      const stranger = randomUUID();
      await store().createProfile(stranger, randomUUID());
      expect(await store().deviceStanding(stranger, device)).toBeUndefined();
      expect(await store().revokeDevice(profile, device, new Date())).toBe(true);
      expect((await store().deviceStanding(profile, device))?.revokedAt).toBeInstanceOf(Date);
      expect(await store().heldEvidence(profile, [randomUUID()])).toEqual(new Map());
      await store().ping();
    });

    it('appends evidence in acceptance order, one batch sequence per upload', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      await store().ingest(profile, randomUUID(), [rec(), rec()], new Date());
      await store().ingest(profile, randomUUID(), [rec()], new Date());
      const rows = await store().listEvidence(profile);
      expect(rows).toHaveLength(3);
      expect(rows.map((r) => r.ingestSeq)).toEqual(
        [...rows.map((r) => r.ingestSeq)].sort((a, b) => a - b),
      );
      expect(rows[0]?.batchSeq).toBe(rows[1]?.batchSeq);
      expect(rows[2]?.batchSeq).toBeGreaterThan(rows[1]?.batchSeq ?? 0);
    });

    it('simultaneous uploads of one record store it once and report the rest as duplicates, never an error', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      const r = rec();
      const outcomes = await Promise.all(
        Array.from({ length: 40 }, () => store().ingest(profile, randomUUID(), [r], new Date())),
      );
      expect(outcomes.flatMap((o) => o.inserted)).toEqual([r.evidence.evidenceId]);
      expect(outcomes.flatMap((o) => o.duplicates)).toHaveLength(39);
      expect(outcomes.flatMap((o) => o.conflicts)).toEqual([]);
      expect(await store().listEvidence(profile)).toHaveLength(1);
    });

    it('tells a retry from a conflict by payload hash, and keeps the original', async () => {
      const a = randomUUID();
      const b = randomUUID();
      await store().createProfile(a, randomUUID());
      await store().createProfile(b, randomUUID());
      const original = rec({ payloadHash: 'h1' });
      expect((await store().ingest(a, randomUUID(), [original], new Date())).inserted).toEqual([
        original.evidence.evidenceId,
      ]);
      expect((await store().ingest(a, randomUUID(), [original], new Date())).duplicates).toEqual([
        original.evidence.evidenceId,
      ]);
      const changed = {
        ...original,
        evidence: { ...original.evidence, payloadHash: 'h2', response: 'b' },
      };
      expect((await store().ingest(a, randomUUID(), [changed], new Date())).conflicts).toEqual([
        original.evidence.evidenceId,
      ]);
      expect((await store().ingest(b, randomUUID(), [original], new Date())).conflicts).toEqual([
        original.evidence.evidenceId,
      ]);
      const kept = await store().listEvidence(a);
      expect(kept).toHaveLength(1);
      expect(kept[0]?.response).toBe('a');
      expect(await store().listEvidence(b)).toHaveLength(0);
    });

    it('keeps verification append-only: the latest row is effective, history is retained', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      const r = rec();
      await store().ingest(profile, randomUUID(), [r], new Date());
      await store().appendVerification(
        r.evidence.evidenceId,
        verification({ trustLevel: 'X', status: 'held', reasons: ['held_anomaly'] }),
      );
      await store().appendVerification(
        r.evidence.evidenceId,
        verification({ trustLevel: 'L', status: 'eligible', reasons: [] }),
      );
      const [row] = await store().listEvidence(profile);
      expect(row?.verification).toMatchObject({ trustLevel: 'L', status: 'eligible' });
    });

    it('counts recent evidence for anomaly detection', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      await store().ingest(profile, randomUUID(), [rec(), rec(), rec()], new Date());
      expect(await store().countEvidenceSince(profile, new Date(Date.now() - 60_000))).toBe(3);
      expect(await store().countEvidenceSince(profile, new Date(Date.now() + 60_000))).toBe(0);
    });

    it('records an experiment exposure once per profile and experiment', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      expect(await store().recordExposure(profile, 'x', 'control', new Date())).toBe(true);
      expect(await store().recordExposure(profile, 'x', 'other', new Date())).toBe(false);
      expect(await store().recordExposure(profile, 'y', 'control', new Date())).toBe(true);
      expect(
        (await store().listExposures(profile)).map((e) => `${e.experimentKey}:${e.variant}`),
      ).toEqual(['x:control', 'y:control']);
    });

    it('logs state transitions append-only and reports the last state per objective', async () => {
      const profile = randomUUID();
      await store().createProfile(profile, randomUUID());
      const row = (from: 'not_started' | 'learning', to: 'learning' | 'practising') => ({
        objectiveId: 'QE1',
        fromState: from,
        toState: to,
        reasonCode: 'x',
        trigger: 'ingest',
        paramsVersion: 'p',
        at: new Date(),
      });
      await store().appendTransitions(profile, [row('not_started', 'learning')]);
      await store().appendTransitions(profile, [row('learning', 'practising')]);
      expect((await store().lastStates(profile)).get('QE1')).toBe('practising');
      expect(await store().listTransitions(profile)).toHaveLength(2);
    });

    // ---- L3: accounts, aliases, sessions --------------------------------------------------------------------------
    const account = (over: { email?: string } = {}) => ({
      id: randomUUID(),
      email: over.email ?? `${randomUUID()}@example.test`,
      passwordHash: 'h',
      failedLogins: 0,
      lockedUntil: null,
      createdAt: new Date(),
    });
    const newAccount = async () => {
      const a = account();
      expect(await store().createAccount(a, { newProfileId: randomUUID() })).toBe('created');
      return (await store().findAccount(a.id))!;
    };

    it('refuses a second profile for a device id that exists and creates nothing', async () => {
      const device = randomUUID();
      const first = randomUUID();
      expect(await store().createProfile(first, device, 'secret-hash')).toBe(true);
      const second = randomUUID();
      expect(await store().createProfile(second, device)).toBe(false);
      expect(await store().profileExists(second)).toBe(false);
      expect((await store().getDevice(device))?.secretHash).toBe('secret-hash');
      expect((await store().getDevice(device))?.profileId).toBe(first);
    });

    it('creates an account with a new profile or a free guest profile, and refuses duplicates and taken profiles', async () => {
      const a = await newAccount();
      expect(
        await store().createAccount(account({ email: a.email }), { newProfileId: randomUUID() }),
      ).toBe('email_taken');
      const guest = randomUUID();
      await store().createProfile(guest, randomUUID());
      const linked = account();
      expect(await store().createAccount(linked, { guestProfileId: guest })).toBe('created');
      expect((await store().findAccount(linked.id))?.profileId).toBe(guest);
      expect(await store().createAccount(account(), { guestProfileId: guest })).toBe(
        'profile_unavailable',
      );
      expect(await store().createAccount(account(), { guestProfileId: randomUUID() })).toBe(
        'profile_unavailable',
      );
      expect(await store().profileStanding(guest)).toEqual({
        kind: 'active',
        accountId: linked.id,
      });
      expect(await store().profileStanding(randomUUID())).toEqual({ kind: 'missing' });
    });

    it('merges a guest once: reads resolve the alias, duplicates are not conflicts, devices stay put', async () => {
      const acct = await newAccount();
      const guest = randomUUID();
      const device = randomUUID();
      await store().createProfile(guest, device);
      const own = rec();
      const theirs = rec();
      await store().ingest(guest, randomUUID(), [theirs], new Date());
      await store().addDevice(acct.profileId, randomUUID());
      const at = new Date();
      expect(await store().mergeGuest(acct.id, guest, at)).toEqual({
        status: 'merged',
        canonicalProfileId: acct.profileId,
      });
      expect(await store().mergeGuest(acct.id, guest, at)).toEqual({
        status: 'already_merged',
        canonicalProfileId: acct.profileId,
      });
      expect(await store().mergeGuest(acct.id, acct.profileId, at)).toMatchObject({
        status: 'already_merged',
      });
      expect(await store().profileStanding(guest)).toEqual({
        kind: 'alias',
        canonicalId: acct.profileId,
      });
      expect((await store().listEvidence(acct.profileId)).map((e) => e.evidenceId)).toEqual([
        theirs.evidence.evidenceId,
      ]);
      expect(await store().countEvidenceSince(acct.profileId, new Date(0))).toBe(1);
      expect(await store().deviceRegisteredAt(acct.profileId, device)).toBeInstanceOf(Date);
      expect((await store().listDevices(acct.profileId)).map((d) => d.id)).toContain(device);
      expect((await store().getDevice(device))?.profileId).toBe(guest);
      // The same record again under the account is a duplicate; a changed payload or another learner's id is a conflict.
      const again = await store().ingest(
        acct.profileId,
        randomUUID(),
        [theirs, { ...theirs, evidence: { ...theirs.evidence, payloadHash: 'other' } }],
        new Date(),
      );
      expect(again.duplicates).toEqual(
        [theirs.evidence.evidenceId, theirs.evidence.evidenceId].slice(0, 1),
      );
      expect(again.conflicts).toEqual([theirs.evidence.evidenceId]);
      const fresh = await store().ingest(acct.profileId, randomUUID(), [own], new Date());
      expect(fresh.inserted).toEqual([own.evidence.evidenceId]);
      // Another account cannot take a profile that is already merged, nor a profile that is an account's own.
      const other = await newAccount();
      expect(await store().mergeGuest(other.id, guest, at)).toEqual({
        status: 'refused',
        reason: 'other_account',
      });
      expect(await store().mergeGuest(other.id, acct.profileId, at)).toEqual({
        status: 'refused',
        reason: 'account_profile',
      });
      expect(await store().mergeGuest(other.id, randomUUID(), at)).toEqual({
        status: 'refused',
        reason: 'guest_unavailable',
      });
    });

    it('rotates a refresh token once: a stale or concurrent presenter loses, and retired tokens stay recognisable', async () => {
      const acct = await newAccount();
      const now = new Date();
      const id = randomUUID();
      const h = [randomUUID(), randomUUID(), randomUUID()];
      await store().createSession({
        id,
        accountId: acct.id,
        refreshHash: h[0]!,
        retiredHashes: [],
        rotatedAt: null,
        createdAt: now,
        lastUsedAt: now,
        expiresAt: new Date(now.getTime() + 1e6),
        revokedAt: null,
        label: null,
      });
      const [a, b] = await Promise.all([
        store().rotateSession(id, h[0]!, h[1]!, now, new Date(now.getTime() + 2e6)),
        store().rotateSession(id, h[0]!, h[2]!, now, new Date(now.getTime() + 2e6)),
      ]);
      expect([a, b].sort()).toEqual(['lost_race', 'rotated']);
      const held = (await store().findSession(id))!;
      expect(held.retiredHashes).toEqual([h[0]]);
      expect((await store().findSessionByRefreshHash(h[0]!))?.id).toBe(id);
      expect((await store().findSessionByRefreshHash(held.refreshHash))?.id).toBe(id);
      expect(await store().findSessionByRefreshHash(randomUUID())).toBeUndefined();
      // Revocation is scoped to the owner.
      expect(await store().revokeSession((await newAccount()).id, id, now)).toBe(false);
      expect(await store().revokeSession(acct.id, id, now)).toBe(true);
      expect(await store().revokeSession(acct.id, id, now)).toBe(false);
      expect(await store().rotateSession(id, held.refreshHash, randomUUID(), now, now)).toBe(
        'lost_race',
      );
      expect(await store().listSessions(acct.id, now)).toEqual([]);
    });

    it('counts failed sign-ins atomically and locks at the limit', async () => {
      const acct = await newAccount();
      const now = new Date();
      const until = new Date(now.getTime() + 60_000);
      await Promise.all(
        Array.from({ length: 3 }, () => store().recordLoginFailure(acct.id, 3, until, now)),
      );
      const locked = (await store().findAccount(acct.id))!;
      expect(locked.lockedUntil?.getTime()).toBe(until.getTime());
      await store().clearLoginFailures(acct.id);
      expect((await store().findAccount(acct.id))?.lockedUntil).toBeNull();
    });

    it('keeps the earliest lesson completion, once per profile, lesson and release, and unions merged guests', async () => {
      const acct = await newAccount();
      const guest = randomUUID();
      await store().createProfile(guest, randomUUID());
      const t = (d: number) => new Date(Date.UTC(2026, 0, d));
      const row = (lessonId: string, day: number, stepsDone = 1) => ({
        lessonId,
        releaseId: '',
        completedAt: t(day),
        stepsDone,
      });
      await store().upsertCompletions(acct.profileId, [row('QE1', 5, 2)], t(20));
      await store().upsertCompletions(acct.profileId, [row('QE1', 9, 1), row('QE1', 3, 1)], t(21));
      await store().upsertCompletions(guest, [row('QE1', 1), row('QE2', 2)], t(22));
      await store().mergeGuest(acct.id, guest, t(23));
      const list = await store().listCompletions(acct.profileId);
      expect(list.map((c) => [c.lessonId, c.completedAt.getTime(), c.stepsDone]).sort()).toEqual(
        [
          ['QE1', t(3).getTime(), 2],
          ['QE2', t(2).getTime(), 1],
        ].sort(),
      );
    });

    it('erases an account, its sessions, its merged guests and all of their rows, and nobody else’s', async () => {
      const acct = await newAccount();
      const guest = randomUUID();
      await store().createProfile(guest, randomUUID());
      await store().mergeGuest(acct.id, guest, new Date());
      await store().ingest(guest, randomUUID(), [rec()], new Date());
      await store().ingest(acct.profileId, randomUUID(), [rec()], new Date());
      const bystander = randomUUID();
      await store().createProfile(bystander, randomUUID());
      await store().ingest(bystander, randomUUID(), [rec()], new Date());
      const now = new Date();
      await store().createSession({
        id: randomUUID(),
        accountId: acct.id,
        refreshHash: randomUUID(),
        retiredHashes: [],
        rotatedAt: null,
        createdAt: now,
        lastUsedAt: now,
        expiresAt: new Date(now.getTime() + 1e6),
        revokedAt: null,
        label: null,
      });
      expect(await store().eraseAccount(acct.id)).toEqual({ profiles: 2, evidence: 2 });
      expect(await store().findAccount(acct.id)).toBeUndefined();
      expect(await store().profileExists(guest)).toBe(false);
      expect(await store().profileExists(acct.profileId)).toBe(false);
      expect(await store().listSessions(acct.id, now)).toEqual([]);
      expect(await store().listEvidence(bystander)).toHaveLength(1);
      expect(await store().eraseAccount(acct.id)).toEqual({ profiles: 0, evidence: 0 });
    });
  });
}

const stores = new Map<string, Store>();
contract('memory', () => new MemoryStore(), true);
let prisma: PrismaStore | undefined;
contract(
  'postgres',
  () => (prisma = new PrismaStore(url as string)),
  !!url,
  async () => {
    await prisma?.onModuleDestroy();
  },
);
