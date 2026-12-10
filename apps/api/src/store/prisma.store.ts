import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type {
  EligibilityStatus,
  ExperienceMode,
  MasteryState,
  TrustLevel,
} from '@chordially/contracts';
import { RETIRED_KEPT } from './store';
import type {
  AccountRecord,
  CreateAccountResult,
  DeviceRecord,
  IngestOutcome,
  LessonCompletionRecord,
  MergeResult,
  ProfileStanding,
  RotateResult,
  SessionRecord,
  NewRecord,
  Store,
  StoredEvidence,
  TransitionRow,
  VerificationRow,
} from './store';

const toVerification = (v: {
  rulesVersion: string;
  verifiedAt: Date;
  trustLevel: string;
  status: string;
  reasons: string[];
  lowerBound: Date;
  upperBound: Date;
}): VerificationRow => ({
  rulesVersion: v.rulesVersion,
  verifiedAt: v.verifiedAt,
  trustLevel: v.trustLevel as TrustLevel,
  status: v.status as EligibilityStatus,
  reasons: v.reasons,
  lowerBound: v.lowerBound,
  upperBound: v.upperBound,
});

@Injectable()
export class PrismaStore implements Store, OnModuleDestroy {
  private readonly db: PrismaClient;

  constructor(url: string) {
    this.db = new PrismaClient({ datasources: { db: { url } } });
  }

  async onModuleDestroy() {
    await this.db.$disconnect();
  }
  async recordExposure(profileId: string, experimentKey: string, variant: string, at: Date) {
    const r = await this.db.experimentExposure.createMany({
      data: [{ profileId, experimentKey, variant, at }],
      skipDuplicates: true,
    });
    return r.count === 1;
  }
  async listExposures(profileId: string) {
    const rows = await this.db.experimentExposure.findMany({
      where: { profileId },
      orderBy: { id: 'asc' },
    });
    return rows.map(({ experimentKey, variant, at }) => ({ experimentKey, variant, at }));
  }
  async ping() {
    await this.db.$queryRaw`SELECT 1`;
  }

  async createProfile(profileId: string, deviceId: string, secretHash?: string) {
    try {
      await this.db.profile.create({
        data: {
          id: profileId,
          devices: { create: { id: deviceId, secretHash: secretHash ?? null } },
        },
      });
      return true;
    } catch (e) {
      // The device id is already registered (to this or another profile): nothing was created, and nothing is issued.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false;
      throw e;
    }
  }
  async profileExists(profileId: string) {
    return (await this.db.profile.count({ where: { id: profileId } })) > 0;
  }
  async addDevice(profileId: string, deviceId: string) {
    const existing = await this.db.device.findUnique({
      where: { id: deviceId },
      select: { profileId: true },
    });
    if (existing) return (await this.family(this.db, profileId)).includes(existing.profileId);
    try {
      await this.db.device.create({ data: { id: deviceId, profileId } });
      return true;
    } catch {
      // Lost a race with a concurrent registration of the same id: re-read to see who owns it.
      const owner = await this.db.device.findUnique({
        where: { id: deviceId },
        select: { profileId: true },
      });
      return !!owner && (await this.family(this.db, profileId)).includes(owner.profileId);
    }
  }
  async deviceRegisteredAt(profileId: string, deviceId: string) {
    const ids = await this.family(this.db, profileId);
    return (
      await this.db.device.findFirst({
        where: { id: deviceId, profileId: { in: ids } },
        select: { createdAt: true },
      })
    )?.createdAt;
  }
  async deviceStanding(profileId: string, deviceId: string) {
    const ids = await this.family(this.db, profileId);
    const d = await this.db.device.findFirst({
      where: { id: deviceId, profileId: { in: ids } },
      select: { createdAt: true, revokedAt: true },
    });
    return d ? { registeredAt: d.createdAt, revokedAt: d.revokedAt } : undefined;
  }
  async heldEvidence(profileId: string, evidenceIds: string[]) {
    const ids = await this.family(this.db, profileId);
    const rows = await this.db.evidence.findMany({
      where: { evidenceId: { in: evidenceIds }, profileId: { in: ids } },
      include: {
        batch: { select: { seq: true } },
        verifications: { orderBy: { id: 'desc' }, take: 1 },
      },
    });
    return new Map(rows.map((r) => [r.evidenceId, this.toStored(r)] as const));
  }
  /** The profile and every guest profile merged into it. */
  private async family(db: Prisma.TransactionClient | PrismaClient, profileId: string) {
    const aliases = await db.profileAlias.findMany({
      where: { canonicalProfileId: profileId },
      select: { aliasProfileId: true },
    });
    return [profileId, ...aliases.map((a) => a.aliasProfileId)];
  }

  async profileStanding(profileId: string): Promise<ProfileStanding> {
    const p = await this.db.profile.findUnique({
      where: { id: profileId },
      select: {
        account: { select: { id: true } },
        aliasOf: { select: { canonicalProfileId: true } },
      },
    });
    if (!p) return { kind: 'missing' };
    if (p.aliasOf) return { kind: 'alias', canonicalId: p.aliasOf.canonicalProfileId };
    return { kind: 'active', accountId: p.account?.id ?? null };
  }
  async getDevice(deviceId: string): Promise<DeviceRecord | undefined> {
    return (await this.db.device.findUnique({ where: { id: deviceId } })) ?? undefined;
  }
  async setDeviceSecret(deviceId: string, secretHash: string) {
    await this.db.device.update({ where: { id: deviceId }, data: { secretHash } });
  }
  async listDevices(profileId: string): Promise<DeviceRecord[]> {
    const ids = await this.family(this.db, profileId);
    return this.db.device.findMany({
      where: { profileId: { in: ids } },
      orderBy: { createdAt: 'asc' },
    });
  }
  async revokeDevice(profileId: string, deviceId: string, at: Date) {
    const ids = await this.family(this.db, profileId);
    const r = await this.db.device.updateMany({
      where: { id: deviceId, profileId: { in: ids }, revokedAt: null },
      data: { revokedAt: at },
    });
    return r.count === 1;
  }

  async createAccount(
    account: Omit<AccountRecord, 'profileId'>,
    profile: { guestProfileId: string } | { newProfileId: string },
  ): Promise<CreateAccountResult> {
    try {
      return await this.db.$transaction(async (tx) => {
        let profileId: string;
        if ('guestProfileId' in profile) {
          profileId = profile.guestProfileId;
          // Lock the guest profile: a concurrent merge or link of the same profile waits here and then sees the result.
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "Profile" WHERE "id" = ${profileId}::uuid FOR UPDATE`;
          if (locked.length === 0) return 'profile_unavailable';
          const taken =
            (await tx.profileAlias.count({ where: { aliasProfileId: profileId } })) +
            (await tx.account.count({ where: { profileId } }));
          if (taken > 0) return 'profile_unavailable';
        } else {
          profileId = profile.newProfileId;
          await tx.profile.create({ data: { id: profileId } });
        }
        await tx.account.create({ data: { ...account, profileId } });
        return 'created';
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const target = JSON.stringify(e.meta?.['target'] ?? '');
        return target.includes('profileId') ? 'profile_unavailable' : 'email_taken';
      }
      throw e;
    }
  }
  async findAccountByEmail(email: string) {
    return (await this.db.account.findUnique({ where: { email } })) ?? undefined;
  }
  async findAccount(accountId: string) {
    return (await this.db.account.findUnique({ where: { id: accountId } })) ?? undefined;
  }
  async recordLoginFailure(accountId: string, max: number, lockUntil: Date, now: Date) {
    // One statement, so concurrent failures count exactly. An expired lock starts a fresh count.
    await this.db.$executeRaw`
      UPDATE "Account" SET
        "failedLogins" = CASE
          WHEN ("lockedUntil" IS NOT NULL AND "lockedUntil" <= ${now}) THEN 1
          WHEN "failedLogins" + 1 >= ${max} THEN 0
          ELSE "failedLogins" + 1 END,
        "lockedUntil" = CASE
          WHEN ("lockedUntil" IS NOT NULL AND "lockedUntil" <= ${now}) THEN NULL
          WHEN "failedLogins" + 1 >= ${max} THEN ${lockUntil}
          ELSE "lockedUntil" END
      WHERE "id" = ${accountId}::uuid`;
  }
  async clearLoginFailures(accountId: string) {
    await this.db.account.updateMany({
      where: { id: accountId },
      data: { failedLogins: 0, lockedUntil: null },
    });
  }
  async createSession(session: SessionRecord) {
    await this.db.learnerSession.create({ data: session });
  }
  async findSession(sessionId: string) {
    return (await this.db.learnerSession.findUnique({ where: { id: sessionId } })) ?? undefined;
  }
  async findSessionByRefreshHash(hash: string) {
    return (
      (await this.db.learnerSession.findFirst({
        where: { OR: [{ refreshHash: hash }, { retiredHashes: { has: hash } }] },
      })) ?? undefined
    );
  }
  async rotateSession(
    sessionId: string,
    presentedHash: string,
    nextHash: string,
    now: Date,
    expiresAt: Date,
  ): Promise<RotateResult> {
    // One statement: only the holder of the current token can rotate it, and a concurrent rotation loses.
    const r = await this.db.$executeRaw`
      UPDATE "LearnerSession" SET
        "retiredHashes" = (array_append(COALESCE("retiredHashes", ARRAY[]::TEXT[]), "refreshHash"))[
          GREATEST(1, COALESCE(cardinality("retiredHashes"), 0) + 2 - ${RETIRED_KEPT}):COALESCE(cardinality("retiredHashes"), 0) + 1],
        "refreshHash" = ${nextHash},
        "rotatedAt" = ${now},
        "lastUsedAt" = ${now},
        "expiresAt" = ${expiresAt}
      WHERE "id" = ${sessionId}::uuid AND "refreshHash" = ${presentedHash} AND "revokedAt" IS NULL`;
    return r === 1 ? 'rotated' : 'lost_race';
  }
  async revokeSession(accountId: string, sessionId: string, at: Date) {
    const r = await this.db.learnerSession.updateMany({
      where: { id: sessionId, accountId, revokedAt: null },
      data: { revokedAt: at },
    });
    return r.count === 1;
  }
  async revokeSessions(accountId: string, at: Date, exceptSessionId?: string) {
    const r = await this.db.learnerSession.updateMany({
      where: {
        accountId,
        revokedAt: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { revokedAt: at },
    });
    return r.count;
  }
  async listSessions(accountId: string, now: Date) {
    return this.db.learnerSession.findMany({
      where: { accountId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async mergeGuest(accountId: string, guestProfileId: string, at: Date): Promise<MergeResult> {
    try {
      return await this.db.$transaction(async (tx) => {
        const account = await tx.account.findUnique({ where: { id: accountId } });
        if (!account) return { status: 'refused', reason: 'guest_unavailable' };
        const canonicalProfileId = account.profileId;
        if (guestProfileId === canonicalProfileId)
          return { status: 'already_merged', canonicalProfileId };
        // Serialise everything that decides this profile's standing (merge, link, register) on its row.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Profile" WHERE "id" = ${guestProfileId}::uuid FOR UPDATE`;
        if (locked.length === 0) return { status: 'refused', reason: 'guest_unavailable' };
        const alias = await tx.profileAlias.findUnique({
          where: { aliasProfileId: guestProfileId },
        });
        if (alias)
          return alias.accountId === accountId
            ? { status: 'already_merged', canonicalProfileId }
            : { status: 'refused', reason: 'other_account' };
        if ((await tx.account.count({ where: { profileId: guestProfileId } })) > 0)
          return { status: 'refused', reason: 'account_profile' };
        await tx.profileAlias.create({
          data: { aliasProfileId: guestProfileId, canonicalProfileId, accountId, mergedAt: at },
        });
        return { status: 'merged', canonicalProfileId };
      });
    } catch (e) {
      // A concurrent merge of the same guest committed first: report what it decided.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        (e.code === 'P2002' || e.code === 'P2034')
      )
        return this.mergeGuest(accountId, guestProfileId, at);
      throw e;
    }
  }

  async eraseAccount(accountId: string) {
    return this.db.$transaction(async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) return { profiles: 0, evidence: 0 };
      const ids = await this.family(tx, account.profileId);
      const evidence = await tx.evidence.count({ where: { profileId: { in: ids } } });
      // Every dependent row cascades from the profile; the account and its sessions cascade from it.
      await tx.profile.deleteMany({ where: { id: { in: ids } } });
      return { profiles: ids.length, evidence };
    });
  }

  async upsertCompletions(
    profileId: string,
    rows: Omit<LessonCompletionRecord, 'receivedAt'>[],
    receivedAt: Date,
  ): Promise<void> {
    for (const r of rows) {
      // Insert if new; otherwise keep the earliest completion. One statement per row, so a retry is a no-op.
      const n = await this.db.$executeRaw`
        INSERT INTO "LessonCompletion" ("profileId","lessonId","releaseId","completedAt","stepsDone","receivedAt")
        VALUES (${profileId}::uuid, ${r.lessonId}, ${r.releaseId}, ${r.completedAt}, ${r.stepsDone}, ${receivedAt})
        ON CONFLICT ("profileId","lessonId","releaseId") DO UPDATE SET
          "completedAt" = LEAST("LessonCompletion"."completedAt", EXCLUDED."completedAt"),
          "stepsDone" = GREATEST("LessonCompletion"."stepsDone", EXCLUDED."stepsDone")
        WHERE "LessonCompletion"."completedAt" > EXCLUDED."completedAt"
           OR "LessonCompletion"."stepsDone" < EXCLUDED."stepsDone"`;
      void n;
    }
  }
  async listCompletions(profileId: string): Promise<LessonCompletionRecord[]> {
    const ids = await this.family(this.db, profileId);
    const rows = await this.db.lessonCompletion.findMany({ where: { profileId: { in: ids } } });
    const best = new Map<string, (typeof rows)[number]>();
    for (const c of rows) {
      const key = `${c.lessonId}|${c.releaseId}`;
      const held = best.get(key);
      if (
        !held ||
        (held.profileId !== profileId &&
          (c.profileId === profileId || c.completedAt < held.completedAt))
      )
        best.set(key, c);
    }
    return [...best.values()].map(({ profileId: _p, ...r }) => r);
  }

  async countEvidenceSince(profileId: string, since: Date) {
    const ids = await this.family(this.db, profileId);
    return this.db.evidence.count({
      where: { profileId: { in: ids }, receivedAt: { gte: since } },
    });
  }

  async ingest(
    profileId: string,
    batchId: string,
    records: NewRecord[],
    receivedAt: Date,
  ): Promise<IngestOutcome> {
    // Two uploads of the same record can both find nothing and both insert; the loser's transaction fails on the
    // primary key. Run it again: it now finds the winner's row and reports a duplicate (or a conflict), as it would
    // have had it arrived a moment later.
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.ingestOnce(profileId, batchId, records, receivedAt);
      } catch (e) {
        const raced = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
        if (!raced || attempt >= 3) throw e;
      }
    }
  }

  private ingestOnce(
    profileId: string,
    batchId: string,
    records: NewRecord[],
    receivedAt: Date,
  ): Promise<IngestOutcome> {
    return this.db.$transaction(async (tx) => {
      const existing = await tx.evidence.findMany({
        where: { evidenceId: { in: records.map((r) => r.evidence.evidenceId) } },
        select: { evidenceId: true, profileId: true, payloadHash: true },
      });
      const known = new Map(existing.map((e) => [e.evidenceId, e]));
      // Evidence that arrived under a guest profile now merged into this one is this learner's own: a repeat of it is a
      // duplicate, not a conflict.
      const mine = new Set(await this.family(tx, profileId));
      const outcome: IngestOutcome = { batchId, inserted: [], duplicates: [], conflicts: [] };
      const fresh: NewRecord[] = [];
      for (const r of records) {
        const prior = known.get(r.evidence.evidenceId);
        if (!prior) fresh.push(r);
        else
          (mine.has(prior.profileId) && prior.payloadHash === r.evidence.payloadHash
            ? outcome.duplicates
            : outcome.conflicts
          ).push(r.evidence.evidenceId);
      }
      if (fresh.length === 0) return outcome;
      await tx.ingestBatch.create({
        data: { id: batchId, profileId, receivedAt, recordCount: fresh.length },
      });
      // createMany inserts in array order, so ingestSeq follows the order the server accepted them.
      await tx.evidence.createMany({
        data: fresh.map(({ evidence: e }) => ({ ...e, profileId, batchId, receivedAt })),
      });
      await tx.evidenceVerification.createMany({
        data: fresh.map(({ evidence, verification: v }) => ({
          evidenceId: evidence.evidenceId,
          ...v,
        })),
      });
      outcome.inserted = fresh.map((r) => r.evidence.evidenceId);
      return outcome;
    });
  }

  async appendVerification(evidenceId: string, row: VerificationRow) {
    await this.db.evidenceVerification.create({ data: { evidenceId, ...row } });
  }

  async listEvidence(profileId: string): Promise<StoredEvidence[]> {
    const ids = await this.family(this.db, profileId);
    const rows = await this.db.evidence.findMany({
      where: { profileId: { in: ids } },
      orderBy: { ingestSeq: 'asc' },
      include: {
        batch: { select: { seq: true } },
        verifications: { orderBy: { id: 'desc' }, take: 1 },
      },
    });
    return rows.map((r) => this.toStored(r));
  }

  private toStored(
    r: Prisma.EvidenceGetPayload<{
      include: { batch: { select: { seq: true } }; verifications: true };
    }>,
  ): StoredEvidence {
    const v = r.verifications[0];
    if (!v) throw new Error(`Evidence ${r.evidenceId} has no verification row`);
    return {
      evidenceId: r.evidenceId,
      payloadHash: r.payloadHash,
      deviceId: r.deviceId,
      deviceSeq: r.deviceSeq,
      itemId: r.itemId,
      packVersion: r.packVersion,
      releaseId: r.releaseId,
      mode: r.mode as ExperienceMode,
      response: r.response,
      presentedAt: r.presentedAt,
      claimedAt: r.claimedAt,
      activeMs: r.activeMs,
      deviceNow: r.deviceNow,
      assisted: r.assisted,
      guessed: r.guessed,
      clientMark: r.clientMark,
      correct: r.correct,
      misconceptionId: r.misconceptionId,
      profileId: r.profileId,
      batchId: r.batchId,
      batchSeq: r.batch.seq,
      ingestSeq: r.ingestSeq,
      receivedAt: r.receivedAt,
      verification: toVerification(v),
    };
  }

  async lastStates(profileId: string) {
    const rows = await this.db.progressTransition.findMany({
      where: { profileId },
      orderBy: { id: 'asc' },
    });
    const out = new Map<string, MasteryState>();
    for (const r of rows) out.set(r.objectiveId, r.toState as MasteryState);
    return out;
  }
  /**
   * Appends only the changes that still start from the objective's latest recorded state. Two callers that computed the
   * same change from the same earlier state (a retried merge, concurrent ingests) are serialised per profile, so the
   * second finds the state already moved and appends nothing: a transition is recorded once.
   */
  async appendTransitions(profileId: string, rows: TransitionRow[]) {
    if (rows.length === 0) return;
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${profileId}, 0))`;
      const latest = new Map<string, string>();
      for (const r of await tx.progressTransition.findMany({
        where: { profileId },
        orderBy: { id: 'asc' },
        select: { objectiveId: true, toState: true },
      }))
        latest.set(r.objectiveId, r.toState);
      const fresh = rows.filter(
        (r) => (latest.get(r.objectiveId) ?? 'not_started') === r.fromState,
      );
      if (fresh.length > 0)
        await tx.progressTransition.createMany({
          data: fresh.map((r) => ({
            ...r,
            profileId,
          })) as Prisma.ProgressTransitionCreateManyInput[],
        });
    });
  }
  async listTransitions(profileId: string) {
    const ids = await this.family(this.db, profileId);
    const rows = await this.db.progressTransition.findMany({
      where: { profileId: { in: ids } },
      orderBy: { id: 'asc' },
    });
    return rows.map((r) => ({
      profileId: r.profileId,
      objectiveId: r.objectiveId,
      fromState: r.fromState as MasteryState,
      toState: r.toState as MasteryState,
      reasonCode: r.reasonCode,
      trigger: r.trigger,
      paramsVersion: r.paramsVersion,
      at: r.at,
    }));
  }
}
